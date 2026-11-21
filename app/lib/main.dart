import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'chat_page.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final ready = await Api.I.load();
  runApp(PersonalAiApp(ready: ready));
}

class PersonalAiApp extends StatelessWidget {
  final bool ready;
  const PersonalAiApp({super.key, required this.ready});

  @override
  Widget build(BuildContext context) {
    final scheme = ColorScheme.fromSeed(
        seedColor: const Color(0xFFE91E63), brightness: Brightness.dark);
    return MaterialApp(
      title: 'सिया',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: scheme,
        useMaterial3: true,
        scaffoldBackgroundColor: const Color(0xFF14101A),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
        ),
      ),
      home: ready ? const ChatPage() : const SetupPage(),
    );
  }
}

/// पहली बार: app secret डालने की स्क्रीन (secret APK में नहीं रखा जाता क्योंकि repo सार्वजनिक है)
class SetupPage extends StatefulWidget {
  const SetupPage({super.key});
  @override
  State<SetupPage> createState() => _SetupPageState();
}

class _SetupPageState extends State<SetupPage> {
  final _url = TextEditingController(text: Api.I.url);
  final _secret = TextEditingController(text: Api.I.secret);
  bool _busy = false;
  bool _hide = true;
  String? _err;

  Future<void> _connect() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    final oldUrl = Api.I.url, oldSecret = Api.I.secret;
    Api.I.url = _url.text.trim();
    Api.I.secret = _secret.text.trim();
    try {
      await Api.I.status();
      await Api.I.save(_url.text, _secret.text);
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const ChatPage()), (_) => false);
    } catch (e) {
      Api.I.url = oldUrl;
      Api.I.secret = oldSecret;
      setState(() => _err = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('जुड़ाव')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          const Icon(Icons.favorite, size: 64, color: Color(0xFFE91E63)),
          const SizedBox(height: 12),
          const Text('पहली बार की सेटिंग',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          const Text(
              'अपना निजी App Secret डालिए। यह केवल इसी फ़ोन में सुरक्षित रहेगा।',
              textAlign: TextAlign.center),
          const SizedBox(height: 24),
          TextField(
            controller: _secret,
            obscureText: _hide,
            autocorrect: false,
            enableSuggestions: false,
            decoration: InputDecoration(
              labelText: 'App Secret',
              suffixIcon: IconButton(
                icon: Icon(_hide ? Icons.visibility : Icons.visibility_off),
                onPressed: () => setState(() => _hide = !_hide),
              ),
            ),
          ),
          const SizedBox(height: 12),
          ExpansionTile(
            title: const Text('उन्नत: सर्वर पता'),
            children: [
              TextField(
                  controller: _url,
                  decoration: const InputDecoration(labelText: 'API URL')),
            ],
          ),
          if (_err != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(_err!, style: const TextStyle(color: Colors.redAccent)),
            ),
          const SizedBox(height: 20),
          FilledButton.icon(
            onPressed: _busy ? null : _connect,
            icon: _busy
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.link),
            label: const Text('जोड़िए'),
          ),
        ],
      ),
    );
  }
}
