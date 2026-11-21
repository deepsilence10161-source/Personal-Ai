import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'main.dart';

/// पात्र, व्यक्तित्व, यादाश्त और model सेटिंग्स
class SettingsPage extends StatefulWidget {
  const SettingsPage({super.key});
  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  final _char = TextEditingController();
  final _user = TextEditingController();
  final _persona = TextEditingController();
  final _summary = TextEditingController();
  String _defaultPersona = '';
  Map<String, double> _s = {};
  bool _loading = true;
  bool _saving = false;
  bool _changed = false;
  String? _err;

  static const _defaults = {
    'temperature': 0.85,
    'top_p': 0.92,
    'top_k': 40.0,
    'min_p': 0.05,
    'repeat_penalty': 1.08,
    'max_tokens': 300.0,
  };

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final j = await Api.I.settingsGet();
      _char.text = j['char_name'] ?? '';
      _user.text = j['user_name'] ?? '';
      _persona.text = j['persona'] ?? '';
      _summary.text = j['summary'] ?? '';
      _defaultPersona = j['default_persona'] ?? '';
      final sm = (j['sampling'] as Map?) ?? {};
      _s = {for (final e in _defaults.entries) e.key: ((sm[e.key] as num?) ?? e.value).toDouble()};
      setState(() => _loading = false);
    } catch (e) {
      setState(() {
        _err = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      await Api.I.settingsSet({
        'char_name': _char.text.trim().isEmpty ? 'सिया' : _char.text.trim(),
        'user_name': _user.text.trim().isEmpty ? 'जुनैद' : _user.text.trim(),
        'persona': _persona.text,
        'summary': _summary.text,
        'sampling': {
          'temperature': _r(_s['temperature']!, 2),
          'top_p': _r(_s['top_p']!, 2),
          'top_k': _s['top_k']!.round(),
          'min_p': _r(_s['min_p']!, 2),
          'repeat_penalty': _r(_s['repeat_penalty']!, 2),
          'max_tokens': _s['max_tokens']!.round(),
        },
      });
      _changed = true;
      _snack('सहेज लिया ✓');
    } catch (e) {
      _snack(e.toString());
    }
    if (mounted) setState(() => _saving = false);
  }

  double _r(double v, int d) => double.parse(v.toStringAsFixed(d));

  void _snack(String t) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(t)));
  }

  Future<bool> _confirm(String title, String body) async =>
      await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('रद्द')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('हाँ')),
          ],
        ),
      ) ==
      true;

  Future<void> _clear() async {
    if (!await _confirm('पूरी बातचीत मिटाएँ?', 'सारे संदेश और यादाश्त (सार) हमेशा के लिए मिट जाएँगे।')) return;
    try {
      await Api.I.clearHistory();
      _summary.clear();
      _changed = true;
      _snack('बातचीत मिटा दी');
    } catch (e) {
      _snack(e.toString());
    }
  }

  Future<void> _logout() async {
    if (!await _confirm('App Secret बदलें?', 'इस फ़ोन से secret हटेगा और दोबारा डालना होगा।')) return;
    await Api.I.forget();
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const SetupPage()), (_) => false);
  }

  Widget _slider(String key, String label, double min, double max, int div, String help, {int dec = 2}) {
    final v = _s[key]!.clamp(min, max);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Expanded(child: Text(label)),
        Text(dec == 0 ? v.round().toString() : v.toStringAsFixed(dec),
            style: const TextStyle(fontWeight: FontWeight.bold)),
      ]),
      Slider(value: v, min: min, max: max, divisions: div, onChanged: (x) => setState(() => _s[key] = x)),
      Text(help, style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 8),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.pop(context, _changed);
      },
      child: Scaffold(
        appBar: AppBar(title: const Text('सेटिंग्स'), actions: [
          IconButton(
            onPressed: _saving || _loading ? null : _save,
            icon: _saving
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.save),
            tooltip: 'सहेजें',
          ),
        ]),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _err != null
                ? Center(child: Text(_err!))
                : ListView(padding: const EdgeInsets.all(16), children: [
                    const _H('पात्र'),
                    TextField(controller: _char, decoration: const InputDecoration(labelText: 'उसका नाम')),
                    const SizedBox(height: 10),
                    TextField(controller: _user, decoration: const InputDecoration(labelText: 'आपका नाम')),
                    const SizedBox(height: 16),
                    const _H('व्यक्तित्व (System prompt)'),
                    Text('खाली छोड़ने पर डिफ़ॉल्ट व्यक्तित्व चलेगा। {{char}} और {{user}} नामों से बदल जाते हैं।',
                        style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _persona,
                      minLines: 6,
                      maxLines: 16,
                      decoration: const InputDecoration(hintText: 'उसका स्वभाव, कहानी, बोलने का ढंग…'),
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: () => setState(() => _persona.text = _defaultPersona),
                        icon: const Icon(Icons.auto_fix_high),
                        label: const Text('डिफ़ॉल्ट से शुरू करें'),
                      ),
                    ),
                    const SizedBox(height: 8),
                    const _H('यादाश्त'),
                    Text('लंबी बातचीत का सार अपने-आप बनता है (हर ~40 संदेशों पर)। आप इसे बदल भी सकते हैं।',
                        style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _summary,
                      minLines: 4,
                      maxLines: 14,
                      decoration: const InputDecoration(hintText: 'अभी कोई सार नहीं'),
                    ),
                    const SizedBox(height: 16),
                    const _H('जवाब की शैली'),
                    _slider('temperature', 'रचनात्मकता (temperature)', 0.1, 1.5, 28,
                        'ज़्यादा = अधिक कल्पनाशील पर कम सटीक। हिंदी वर्तनी के लिए 0.7–0.9 अच्छा।'),
                    _slider('min_p', 'min_p', 0.0, 0.3, 30, 'अजीब शब्दों को रोकता है। हिंदी में गलतियाँ दिखें तो 0.08–0.12 करें।'),
                    _slider('top_p', 'top_p', 0.5, 1.0, 50, 'शब्द चुनने का दायरा।'),
                    _slider('top_k', 'top_k', 0, 100, 100, '0 = बंद।', dec: 0),
                    _slider('repeat_penalty', 'दोहराव रोक', 1.0, 1.3, 30, 'ज़्यादा = कम दोहराव (बहुत ज़्यादा से भाषा बिगड़ती है)।'),
                    _slider('max_tokens', 'जवाब की अधिकतम लंबाई', 60, 800, 74,
                        '~16 टोकन/सेकंड — 300 टोकन ≈ 19 सेकंड।', dec: 0),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => setState(() => _s = Map.of(_defaults)),
                        child: const Text('शैली डिफ़ॉल्ट करें'),
                      ),
                    ),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: _saving ? null : _save,
                      icon: const Icon(Icons.save),
                      label: const Text('सहेजें'),
                    ),
                    const Divider(height: 40),
                    OutlinedButton.icon(
                      onPressed: _clear,
                      icon: const Icon(Icons.delete_forever, color: Colors.redAccent),
                      label: const Text('पूरी बातचीत मिटाएँ'),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: _logout,
                      icon: const Icon(Icons.key),
                      label: const Text('App Secret बदलें'),
                    ),
                    const SizedBox(height: 30),
                  ]),
      ),
    );
  }
}

class _H extends StatelessWidget {
  final String t;
  const _H(this.t);
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(t,
            style: TextStyle(
                fontSize: 16, fontWeight: FontWeight.bold, color: Theme.of(context).colorScheme.primary)),
      );
}
