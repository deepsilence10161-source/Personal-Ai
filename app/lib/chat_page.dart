import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'server_page.dart';
import 'settings_page.dart';

class ChatPage extends StatefulWidget {
  const ChatPage({super.key});
  @override
  State<ChatPage> createState() => _ChatPageState();
}

class _ChatPageState extends State<ChatPage> with WidgetsBindingObserver {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final List<Msg> _msgs = [];
  ServerStatus? _st;
  String _char = 'सिया';
  bool _sending = false;
  bool _loadingMore = false;
  bool _noMore = false;
  bool _powerBusy = false;
  double? _lastTps;
  Timer? _timer;
  bool _foreground = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_onScroll);
    _init();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    _foreground = s == AppLifecycleState.resumed;
    if (_foreground) {
      _poll();
    } else {
      _timer?.cancel();
    }
  }

  Future<void> _init() async {
    _poll();
    try {
      final s = await Api.I.settingsGet();
      if (mounted) setState(() => _char = s['char_name'] ?? _char);
    } catch (_) {}
    await _loadLatest();
  }

  // ---------- स्थिति की निगरानी ----------
  Future<void> _poll() async {
    _timer?.cancel();
    try {
      final st = await Api.I.status();
      if (!mounted) return;
      final wasOnline = _st?.online ?? false;
      setState(() => _st = st);
      if (!wasOnline && st.online) _snack('$_char जाग गई है — बात कीजिए 💕');
    } on ApiException catch (e) {
      if (e.unauthorized && mounted) {
        _snack(e.toString());
      }
    } catch (_) {}
    if (!mounted || !_foreground) return;
    final st = _st;
    // चालू होते समय तेज़ जाँच (इसी से कतार में अटके kernel को धक्का भी मिलता है)
    final fast = st != null && (st.busy || (st.online && st.desired == 'sleep'));
    _timer = Timer(Duration(seconds: fast ? 10 : 30), _poll);
  }

  Future<void> _wake() async {
    setState(() => _powerBusy = true);
    try {
      _snack(await Api.I.wake());
    } catch (e) {
      _snack(e.toString());
    }
    if (mounted) setState(() => _powerBusy = false);
    _poll();
  }

  Future<void> _sleep() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('सुलाएँ?'),
        content: Text('$_char को सुला दें? GPU का समय बचेगा। दोबारा जगाने में लगभग 3 मिनट लगेंगे।'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('नहीं')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('सुलाएँ')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _powerBusy = true);
    try {
      _snack(await Api.I.sleep());
    } catch (e) {
      _snack(e.toString());
    }
    if (mounted) setState(() => _powerBusy = false);
    _poll();
  }

  // ---------- संदेश ----------
  Future<void> _loadLatest() async {
    try {
      final list = await Api.I.history(limit: 60);
      if (!mounted) return;
      setState(() {
        _msgs
          ..clear()
          ..addAll(list);
        _noMore = list.length < 60;
      });
    } catch (e) {
      _snack(e.toString());
    }
  }

  Future<void> _refreshTail() async {
    try {
      final list = await Api.I.history(limit: 30);
      if (!mounted) return;
      setState(() {
        final minId = list.isEmpty ? 1 << 62 : list.first.id;
        _msgs.removeWhere((m) => m.id < 0 || m.id >= minId);
        _msgs.addAll(list);
      });
    } catch (_) {}
  }

  void _onScroll() {
    // reverse list: ऊपर पहुँचने पर पुराने संदेश लाओ
    if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) {
      _loadMore();
    }
  }

  Future<void> _loadMore() async {
    if (_loadingMore || _noMore || _msgs.isEmpty) return;
    _loadingMore = true;
    try {
      final firstId = _msgs.firstWhere((m) => m.id > 0, orElse: () => _msgs.first).id;
      final list = await Api.I.history(limit: 50, beforeId: firstId);
      if (mounted) {
        setState(() {
          _msgs.insertAll(0, list);
          _noMore = list.length < 50;
        });
      }
    } catch (_) {}
    _loadingMore = false;
  }

  bool get _online => _st?.online == true && _st?.desired != 'sleep';

  Future<void> _send() async {
    final text = _input.text.trim();
    if (text.isEmpty || _sending) return;
    if (!_online) {
      _offlinePrompt();
      return;
    }
    setState(() {
      _sending = true;
      _msgs.add(Msg(-DateTime.now().millisecondsSinceEpoch, 'user', text, DateTime.now()));
      _input.clear();
    });
    try {
      final r = await Api.I.chat(text);
      _lastTps = r.tps;
      await _refreshTail();
    } on ApiException catch (e) {
      await _refreshTail();
      _snack(e.toString());
      if (e.offline) _poll();
    }
    if (mounted) setState(() => _sending = false);
  }

  Future<void> _regenerate() async {
    if (_sending) return;
    if (!_online) {
      _offlinePrompt();
      return;
    }
    setState(() {
      _sending = true;
      if (_msgs.isNotEmpty && !_msgs.last.mine) _msgs.removeLast();
    });
    try {
      final r = await Api.I.regenerate();
      _lastTps = r.tps;
    } catch (e) {
      _snack(e.toString());
    }
    await _refreshTail();
    if (mounted) setState(() => _sending = false);
  }

  Future<void> _delete(Msg m) async {
    if (m.id < 0) return;
    setState(() => _msgs.removeWhere((x) => x.id == m.id));
    try {
      await Api.I.deleteMessage(m.id);
    } catch (e) {
      _snack(e.toString());
      _loadLatest();
    }
  }

  Future<void> _edit(Msg m) async {
    // अपना संदेश बदलना: उसे और उसके बाद के सब संदेश हटाकर बॉक्स में भर दो
    final after = _msgs.where((x) => x.id >= m.id && x.id > 0).toList();
    setState(() {
      _msgs.removeWhere((x) => x.id >= m.id);
      _input.text = m.content;
    });
    for (final x in after) {
      try {
        await Api.I.deleteMessage(x.id);
      } catch (_) {}
    }
  }

  void _offlinePrompt() {
    final st = _st;
    if (st != null && st.busy) {
      _snack('${st.label}… थोड़ा रुकिए');
      return;
    }
    _snack('$_char सो रही है।', action: SnackBarAction(label: 'जगाएँ', onPressed: _wake));
  }

  void _snack(String t, {SnackBarAction? action}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(t), action: action));
  }

  void _msgMenu(Msg m, bool isLast) {
    showModalBottomSheet(
      context: context,
      builder: (c) => SafeArea(
        child: Wrap(children: [
          ListTile(
            leading: const Icon(Icons.copy),
            title: const Text('कॉपी करें'),
            onTap: () {
              Clipboard.setData(ClipboardData(text: m.content));
              Navigator.pop(c);
              _snack('कॉपी हो गया');
            },
          ),
          if (!m.mine && isLast)
            ListTile(
              leading: const Icon(Icons.refresh),
              title: const Text('दोबारा लिखवाएँ'),
              onTap: () {
                Navigator.pop(c);
                _regenerate();
              },
            ),
          if (m.mine)
            ListTile(
              leading: const Icon(Icons.edit),
              title: const Text('बदलें (इसके बाद के संदेश हटेंगे)'),
              onTap: () {
                Navigator.pop(c);
                _edit(m);
              },
            ),
          ListTile(
            leading: const Icon(Icons.delete_outline, color: Colors.redAccent),
            title: const Text('हटाएँ'),
            onTap: () {
              Navigator.pop(c);
              _delete(m);
            },
          ),
        ]),
      ),
    );
  }

  // ---------- UI ----------
  @override
  Widget build(BuildContext context) {
    final st = _st;
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 8,
        title: Row(children: [
          CircleAvatar(
            backgroundColor: cs.primaryContainer,
            child: Text(_char.isNotEmpty ? _char.characters.first : '?'),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_char, style: const TextStyle(fontSize: 18)),
              Row(children: [
                _Dot(st),
                const SizedBox(width: 5),
                Flexible(
                  child: Text(
                    st == null ? 'जाँच रहे हैं…' : st.label,
                    style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ]),
            ]),
          ),
        ]),
        actions: [
          _powerButton(st),
          IconButton(
            tooltip: 'सर्वर',
            icon: const Icon(Icons.dns_outlined),
            onPressed: () async {
              await Navigator.push(context, MaterialPageRoute(builder: (_) => const ServerPage()));
              _poll();
            },
          ),
          IconButton(
            tooltip: 'सेटिंग्स',
            icon: const Icon(Icons.tune),
            onPressed: () async {
              final changed = await Navigator.push<bool>(
                  context, MaterialPageRoute(builder: (_) => const SettingsPage()));
              if (changed == true) _init();
            },
          ),
        ],
      ),
      body: Column(children: [
        if (st != null && !_online) _Banner(st: st, onWake: _wake, busy: _powerBusy),
        Expanded(
          child: _msgs.isEmpty
              ? Center(
                  child: Text('अभी कोई बातचीत नहीं।\n$_char को जगाइए और कुछ कहिए 💬',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: cs.onSurfaceVariant)))
              : ListView.builder(
                  controller: _scroll,
                  reverse: true,
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  itemCount: _msgs.length + (_sending ? 1 : 0),
                  itemBuilder: (c, i) {
                    if (_sending && i == 0) return _Typing(name: _char);
                    final idx = _msgs.length - 1 - (i - (_sending ? 1 : 0));
                    final m = _msgs[idx];
                    final isLast = idx == _msgs.length - 1;
                    return _Bubble(
                      m: m,
                      onLong: () => _msgMenu(m, isLast),
                      footer: (!m.mine && isLast && !_sending && _lastTps != null)
                          ? '${_lastTps!.toStringAsFixed(1)} टोकन/से.'
                          : null,
                    );
                  },
                ),
        ),
        if (!_sending && _msgs.isNotEmpty && _msgs.last.mine && _online)
          TextButton.icon(
              onPressed: _regenerate,
              icon: const Icon(Icons.reply),
              label: Text('$_char से जवाब माँगें')),
        _inputBar(cs),
      ]),
    );
  }

  Widget _powerButton(ServerStatus? st) {
    if (_powerBusy) {
      return const Padding(
        padding: EdgeInsets.all(14),
        child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
      );
    }
    final awake = st != null && (st.online || st.busy) && st.desired != 'sleep';
    return IconButton(
      tooltip: awake ? 'सुलाएँ' : 'जगाएँ',
      icon: Icon(awake ? Icons.bedtime : Icons.wb_sunny,
          color: awake ? Colors.lightBlueAccent : Colors.amber),
      onPressed: awake ? _sleep : _wake,
    );
  }

  Widget _inputBar(ColorScheme cs) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: TextField(
              controller: _input,
              minLines: 1,
              maxLines: 5,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(
                hintText: _online ? 'कुछ कहिए… (*क्रिया* तारांकन में)' : '$_char सो रही है',
                contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
              ),
            ),
          ),
          const SizedBox(width: 6),
          IconButton.filled(
            onPressed: _sending ? null : _send,
            icon: const Icon(Icons.send),
          ),
        ]),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  final ServerStatus? st;
  const _Dot(this.st);
  @override
  Widget build(BuildContext context) {
    Color c = Colors.grey;
    if (st != null) {
      if (st!.online && st!.desired != 'sleep') {
        c = Colors.greenAccent;
      } else if (st!.busy) {
        c = Colors.amber;
      }
    }
    return Container(width: 8, height: 8, decoration: BoxDecoration(color: c, shape: BoxShape.circle));
  }
}

class _Banner extends StatefulWidget {
  final ServerStatus st;
  final VoidCallback onWake;
  final bool busy;
  const _Banner({required this.st, required this.onWake, required this.busy});
  @override
  State<_Banner> createState() => _BannerState();
}

class _BannerState extends State<_Banner> {
  Timer? _t;
  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final cs = Theme.of(context).colorScheme;
    String sub;
    if (st.busy) {
      final w = st.wakeAt;
      final secs = w == null ? 0 : DateTime.now().difference(w).inSeconds;
      final mm = (secs ~/ 60).toString(), ss = (secs % 60).toString().padLeft(2, '0');
      sub = st.status == 'queued'
          ? 'Kaggle पर GPU मिलने का इंतज़ार • $mm:$ss${st.nudges > 0 ? ' • ${st.nudges} बार धक्का' : ''}'
          : 'मॉडल लोड हो रहा है • $mm:$ss (आमतौर पर ~3 मिनट)';
    } else if (st.online && st.desired == 'sleep') {
      sub = 'बंद हो रहा है…';
    } else {
      sub = st.lastError != null ? 'पिछली त्रुटि: ${st.lastError}' : 'जगाने में लगभग 3 मिनट लगते हैं (+ कतार)';
    }
    return Material(
      color: cs.surfaceContainerHigh,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 10, 10),
        child: Row(children: [
          if (st.busy)
            const Padding(
              padding: EdgeInsets.only(right: 12),
              child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
            ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(st.label, style: const TextStyle(fontWeight: FontWeight.bold)),
              Text(sub, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
            ]),
          ),
          if (!st.busy && !(st.online && st.desired == 'sleep'))
            FilledButton.icon(
              onPressed: widget.busy ? null : widget.onWake,
              icon: const Icon(Icons.wb_sunny),
              label: const Text('जगाएँ'),
            ),
        ]),
      ),
    );
  }
}

class _Typing extends StatelessWidget {
  final String name;
  const _Typing({required this.name});
  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
          const SizedBox(width: 10),
          Text('$name लिख रही है…', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ]),
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  final Msg m;
  final VoidCallback onLong;
  final String? footer;
  const _Bubble({required this.m, required this.onLong, this.footer});

  // *क्रिया* को तिरछे, हल्के रंग में दिखाओ (roleplay शैली)
  List<TextSpan> _spans(String t, Color dim) {
    final parts = t.split('*');
    return [
      for (var i = 0; i < parts.length; i++)
        if (parts[i].isNotEmpty)
          TextSpan(
            text: parts[i],
            style: i.isOdd ? TextStyle(fontStyle: FontStyle.italic, color: dim) : null,
          ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final mine = m.mine;
    final bg = mine ? cs.primaryContainer : cs.surfaceContainerHighest;
    final fg = mine ? cs.onPrimaryContainer : cs.onSurface;
    final t = m.at;
    final time = t == null ? '' : '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: GestureDetector(
        onLongPress: onLong,
        child: Container(
          constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.82),
          margin: const EdgeInsets.symmetric(vertical: 4),
          padding: const EdgeInsets.fromLTRB(12, 9, 12, 6),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.only(
              topLeft: const Radius.circular(16),
              topRight: const Radius.circular(16),
              bottomLeft: Radius.circular(mine ? 16 : 4),
              bottomRight: Radius.circular(mine ? 4 : 16),
            ),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Text.rich(
                TextSpan(
                  style: TextStyle(color: fg, fontSize: 16, height: 1.4),
                  children: _spans(m.content, fg.withValues(alpha: 0.7)),
                ),
              ),
            ),
            const SizedBox(height: 2),
            Text(
              [time, if (footer != null) footer!].where((s) => s.isNotEmpty).join(' • '),
              style: TextStyle(fontSize: 10, color: fg.withValues(alpha: 0.6)),
            ),
          ]),
        ),
      ),
    );
  }
}
