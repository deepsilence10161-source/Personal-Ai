# Cydonia 24B v4.3 — Kaggle 2×T4 सर्वर (llama.cpp + Cloudflare quick tunnel)
# App से नियंत्रित: Supabase की server_status table में desired_state='sleep' होते ही बंद,
# idle_stop_min मिनट तक कोई जवाब न बने तो भी अपने-आप बंद।
import os, sys, time, re, json, shutil, tarfile, subprocess, urllib.request, threading

API_KEY    = "__API_KEY__"
SB_URL     = "https://lqfddcwwdofljmszfaqt.supabase.co"
SB_KEY     = "sb_publishable_9gRx5EMJyDmuBVgsK3o9tg_JpSkULul"
SB_TOKEN   = "__SB_TOKEN__"
MODEL_REPO = os.environ.get("MODEL_REPO", "bartowski/TheDrummer_Cydonia-24B-v4.3-GGUF")
MODEL_FILE = os.environ.get("MODEL_FILE", "TheDrummer_Cydonia-24B-v4.3-Q4_K_M.gguf")
ALIAS      = "cydonia-24b-v4.3"
CTX_SIZE   = int(os.environ.get("CTX_SIZE", "16384"))
LLAMA_TAG  = "b12602"
CF_VERSION = "2026.11.1"
PORT       = 8000
LOCAL_TEST = os.environ.get("LOCAL_TEST") == "1"
T0 = time.time()

def log(*a):
    print(f"[{(time.time()-T0)/60:5.1f}m]", *a, flush=True)

def sb_rpc(status, base_url=None, tps=None):
    try:
        body = json.dumps({"p_token": SB_TOKEN, "p_base_url": base_url, "p_model": ALIAS,
                           "p_status": status, "p_tps": tps}).encode()
        req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/report_server_status", data=body,
                                     headers={"apikey": SB_KEY, "Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as e:
        log("Supabase report त्रुटि:", e)

def sb_control():
    """(desired_state, idle_stop_min) — पढ़ न पाए तो (None, None)"""
    try:
        req = urllib.request.Request(f"{SB_URL}/rest/v1/server_status?select=desired_state,idle_stop_min&id=eq.1",
                                     headers={"apikey": SB_KEY})
        row = json.loads(urllib.request.urlopen(req, timeout=10).read())[0]
        return row["desired_state"], int(row["idle_stop_min"])
    except Exception as e:
        log("Supabase पढ़ने में त्रुटि:", e)
        return None, None

def sh(cmd):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()

sb_rpc("starting")
SCRATCH = "/kaggle/tmp" if os.path.isdir("/kaggle") else os.path.abspath("scratch")
os.makedirs(SCRATCH, exist_ok=True)
log("GPU:\n" + sh("nvidia-smi --query-gpu=index,name,memory.total --format=csv,noheader"))

# ---------- llama.cpp + cudart + cloudflared: साथ-साथ डाउनलोड ----------
REL = f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA_TAG}"
lroot, cud = os.path.join(SCRATCH, "llama"), os.path.join(SCRATCH, "cudart")
cf = os.path.join(SCRATCH, "cloudflared")
def fetch_extract(url, dest):
    os.makedirs(dest, exist_ok=True)
    tgz = dest + ".tgz"
    urllib.request.urlretrieve(url, tgz)
    with tarfile.open(tgz) as tf:
        tf.extractall(dest, filter="data")
    os.remove(tgz)
jobs = [threading.Thread(target=fetch_extract, args=(f"{REL}/llama-{LLAMA_TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz", lroot)),
        threading.Thread(target=urllib.request.urlretrieve,
                         args=(f"https://github.com/cloudflare/cloudflared/releases/download/{CF_VERSION}/cloudflared-linux-amd64", cf))]
if not LOCAL_TEST:
    jobs.append(threading.Thread(target=fetch_extract,
                                 args=(f"{REL}/cudart-llama-{LLAMA_TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz", cud)))
for j in jobs: j.start()

# ---------- मॉडल: पहले Kaggle में रखी कॉपी ----------
model_path = None
for dp, _, fs in os.walk("/kaggle/input"):
    if MODEL_FILE in fs:
        model_path = os.path.join(dp, MODEL_FILE); break
if model_path:
    log("Kaggle में रखा मॉडल:", model_path)
else:
    sh(f"{sys.executable} -m pip install -q -U huggingface_hub hf_xet")
    from huggingface_hub import hf_hub_download
    log("Hugging Face से डाउनलोड…")
    model_path = hf_hub_download(MODEL_REPO, MODEL_FILE, local_dir=os.path.join(SCRATCH, "model"))
for j in jobs: j.join()
os.chmod(cf, 0o755)

def find(root, name):
    for dp, _, fs in os.walk(root):
        if name in fs:
            return os.path.join(dp, name)
SERVER = find(lroot, "llama-server")
bindir = os.path.dirname(SERVER)
if not LOCAL_TEST:
    for dp, _, fs in os.walk(cud):
        for f in fs:
            if not os.path.exists(os.path.join(bindir, f)):
                shutil.copy2(os.path.join(dp, f), bindir, follow_symlinks=False)
log("इंजन तैयार:", sh(f"{SERVER} --version").splitlines()[0])

# ---------- llama-server ----------
srv_log = os.path.join(SCRATCH, "server.log")
server = subprocess.Popen([SERVER, "-m", model_path, "--alias", ALIAS, "--host", "127.0.0.1", "--port", str(PORT),
                           "--api-key", API_KEY, "--split-mode", "layer", "--tensor-split", "1,1",
                           "--n-gpu-layers", "all", "--ctx-size", str(CTX_SIZE), "--parallel", "1", "--metrics"],
                          stdout=open(srv_log, "w"), stderr=subprocess.STDOUT)

def local(path, body=None, timeout=10):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data=body,
                                 headers={"Authorization": "Bearer " + API_KEY, "Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=timeout).read().decode()

def shutdown(reason, code=0):
    log("बंद:", reason)
    for p in (globals().get("tunnel"), server):
        if p and p.poll() is None:
            p.terminate()
    sb_rpc("offline")
    sys.exit(code)

while True:
    if server.poll() is not None:
        print(open(srv_log).read()[-6000:]); shutdown("llama-server शुरू नहीं हुआ", 1)
    try:
        local("/health"); break
    except Exception:
        time.sleep(2)
log("✅ मॉडल GPU में |", " | ".join(re.findall(r"offloaded \d+/\d+ layers to GPU", open(srv_log).read())))
# warm-up: पहली असली request धीमी न हो
local("/v1/chat/completions", json.dumps({"model": ALIAS, "max_tokens": 1,
      "messages": [{"role": "user", "content": "नमस्ते"}]}).encode(), timeout=300)

# ---------- tunnel ----------
def start_tunnel():
    tlog = os.path.join(SCRATCH, "tunnel.log")
    p = subprocess.Popen([cf, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
                         stdout=open(tlog, "w"), stderr=subprocess.STDOUT)
    for _ in range(60):
        time.sleep(1)
        m = re.findall(r"https://[a-z0-9-]+\.trycloudflare\.com", open(tlog).read())
        if m:
            u = m[-1]
            for _ in range(20):           # DNS/route तैयार होने तक
                try:
                    urllib.request.urlopen(u + "/health", timeout=5).read(); break
                except Exception:
                    time.sleep(1)
            return p, u
        if p.poll() is not None:
            break
    log("tunnel log:\n" + open(tlog).read()[-2000:])
    return p, None
tunnel, url = start_tunnel()
if not url:
    shutdown("tunnel नहीं बना", 1)
sb_rpc("online", f"{url}/v1")
log("✅ ONLINE", f"{url}/v1")

# ---------- निगरानी ----------
def tokens_total():
    try:
        m = re.search(r"llamacpp:tokens_predicted_total\s+([\d.e+]+)", local("/metrics"))
        return float(m.group(1)) if m else 0.0
    except Exception:
        return None
last_tok, last_active, last_beat = tokens_total(), time.time(), time.time()
while True:
    time.sleep(15)
    if server.poll() is not None:
        print(open(srv_log).read()[-4000:]); shutdown("llama-server रुक गया", 1)
    if tunnel.poll() is not None:
        log("tunnel फिर से…")
        tunnel, url = start_tunnel()
        if not url:
            shutdown("tunnel दोबारा नहीं बना", 1)
        sb_rpc("online", f"{url}/v1")
    tok = tokens_total()
    if tok is not None and tok != last_tok:
        last_tok, last_active = tok, time.time()
    desired, idle_min = sb_control()
    if desired == "sleep":
        shutdown("app से सुलाया गया")
    if idle_min and time.time() - last_active >= idle_min * 60:
        shutdown(f"{idle_min} मिनट से कोई बातचीत नहीं")
    if time.time() - last_beat >= 120:
        sb_rpc("online", f"{url}/v1"); last_beat = time.time()
