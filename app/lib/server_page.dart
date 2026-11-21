import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';

/// सर्वर नियंत्रण: जगाना/सुलाना, GPU कोटा, अपने-आप बंद होने का समय
class ServerPage extends StatefulWidget {
  const ServerPage({super.key});
  @override
  State<ServerPage> createState() => _ServerPageState();
}

class _ServerPageState extends State<ServerPage> {
  ServerStatus? _st;
  String? _err;
  bool _busy = false;
  Timer? _t;
  static const _idleChoices = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120];

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    _t?.cancel();
    try {
      final st = await Api.I.status();
      if (mounted) setState(() {
        _st = st;
        _err = null;
      });
    } catch (e) {
      if (mounted) setState(() => _err = e.toString());
    }
    if (mounted) _t = Timer(const Duration(seconds: 10), _refresh);
  }

  Future<void> _do(Future<String> Function() f) async {
    setState(() => _busy = true);
    try {
      final m = await f();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
    if (mounted) setState(() => _busy = false);
    _refresh();
  }

  Future<void> _setIdle(int m) async {
    setState(() => _busy = true);
    try {
      await Api.I.setIdle(m);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
    if (mounted) setState(() => _busy = false);
    _refresh();
  }

  String _fmt(DateTime? d) {
    if (d == null) return '—';
    const days = ['सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि', 'रवि'];
    return '${days[d.weekday - 1]}, ${d.day}/${d.month} ${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final st = _st;
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: const Text('सर्वर'), actions: [
        IconButton(onPressed: _refresh, icon: const Icon(Icons.refresh)),
      ]),
      body: st == null
          ? Center(child: _err != null ? Text(_err!) : const CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Icon(st.online ? Icons.cloud_done : st.busy ? Icons.cloud_sync : Icons.cloud_off,
                            color: st.online ? Colors.greenAccent : st.busy ? Colors.amber : Colors.grey, size: 32),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(st.label,
                              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                        ),
                      ]),
                      const SizedBox(height: 12),
                      _row('Kaggle स्थिति', st.kaggle),
                      _row('मॉडल', 'Cydonia 24B v4.3'),
                      if (st.tps != null) _row('गति', '${st.tps!.toStringAsFixed(1)} टोकन/सेकंड'),
                      if (st.online && st.startedAt != null) _row('चालू हुआ', _fmt(st.startedAt)),
                      if (st.busy && st.nudges > 0) _row('कतार में धक्के', '${st.nudges}/6'),
                      if (st.lastError != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text('त्रुटि: ${st.lastError}', style: const TextStyle(color: Colors.redAccent)),
                        ),
                      const SizedBox(height: 16),
                      Row(children: [
                        Expanded(
                          child: FilledButton.icon(
                            onPressed: _busy || st.online || st.busy ? null : () => _do(Api.I.wake),
                            icon: const Icon(Icons.wb_sunny),
                            label: const Text('जगाएँ'),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: FilledButton.tonalIcon(
                            onPressed: _busy || !(st.online || st.busy) || st.desired == 'sleep'
                                ? null
                                : () => _do(Api.I.sleep),
                            icon: const Icon(Icons.bedtime),
                            label: const Text('सुलाएँ'),
                          ),
                        ),
                      ]),
                    ]),
                  ),
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Text('साप्ताहिक GPU कोटा', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 10),
                      LinearProgressIndicator(
                        value: st.totalH == 0 ? 0 : (st.usedH / st.totalH).clamp(0, 1),
                        minHeight: 10,
                        borderRadius: BorderRadius.circular(5),
                      ),
                      const SizedBox(height: 8),
                      Text('${st.usedH.toStringAsFixed(1)} घंटे उपयोग • '
                          '${(st.totalH - st.usedH).clamp(0, 999).toStringAsFixed(1)} घंटे बचे (कुल ${st.totalH.toStringAsFixed(0)})'),
                      Text('नया कोटा: ${_fmt(st.refreshAt)}', style: TextStyle(color: cs.onSurfaceVariant)),
                    ]),
                  ),
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Text('अपने-आप सोना', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 4),
                      Text('इतने मिनट तक कोई बात न हो तो सर्वर खुद बंद हो जाएगा, ताकि GPU बर्बाद न हो।',
                          style: TextStyle(color: cs.onSurfaceVariant)),
                      const SizedBox(height: 10),
                      Wrap(spacing: 8, runSpacing: 4, children: [
                        for (final m in _idleChoices)
                          ChoiceChip(
                            label: Text('$m मि.'),
                            selected: st.idleMin == m,
                            onSelected: _busy ? null : (_) => _setIdle(m),
                          ),
                      ]),
                      const SizedBox(height: 8),
                      Text('सुझाव: 5–10 मिनट। जगाने में ~3 मिनट लगते हैं, इसलिए बहुत छोटा समय रखने पर बार-बार इंतज़ार करना पड़ेगा।',
                          style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
                    ]),
                  ),
                ),
              ]),
            ),
    );
  }

  Widget _row(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          SizedBox(width: 130, child: Text(k, style: const TextStyle(color: Colors.white70))),
          Expanded(child: Text(v)),
        ]),
      );
}
