// Supabase Edge Function "api" से बात करने वाली परत।
// ऐप में कोई Kaggle token या model key नहीं है — केवल app secret (पहली बार डाला जाता है)।
import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const String kDefaultUrl =
    'https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/api';

class ApiException implements Exception {
  final int code;
  final String message;
  ApiException(this.code, this.message);
  bool get offline => code == 409 || message == 'SERVER_OFFLINE';
  bool get unauthorized => code == 401;

  @override
  String toString() {
    if (offline) return 'सर्वर सो रहा है — पहले जगाइए।';
    if (unauthorized) return 'App secret गलत है।';
    if (code == -1) return 'इंटरनेट/नेटवर्क की समस्या: $message';
    return message;
  }
}

class Api {
  Api._();
  static final Api I = Api._();

  String url = kDefaultUrl;
  String secret = '';

  Future<bool> load() async {
    final p = await SharedPreferences.getInstance();
    url = p.getString('api_url') ?? kDefaultUrl;
    secret = p.getString('app_secret') ?? '';
    return secret.isNotEmpty;
  }

  Future<void> save(String u, String s) async {
    final p = await SharedPreferences.getInstance();
    url = u.trim();
    secret = s.trim();
    await p.setString('api_url', url);
    await p.setString('app_secret', secret);
  }

  Future<void> forget() async {
    final p = await SharedPreferences.getInstance();
    await p.remove('app_secret');
    secret = '';
  }

  Future<Map<String, dynamic>> call(String action,
      [Map<String, dynamic> extra = const {},
      Duration timeout = const Duration(seconds: 40)]) async {
    http.Response r;
    try {
      r = await http
          .post(Uri.parse(url),
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'x-app-secret': secret,
              },
              body: jsonEncode({'action': action, ...extra}))
          .timeout(timeout);
    } on TimeoutException {
      throw ApiException(-1, 'समय सीमा समाप्त');
    } catch (e) {
      throw ApiException(-1, e.toString());
    }
    Map<String, dynamic> j;
    try {
      j = jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {
      throw ApiException(r.statusCode, 'अमान्य उत्तर (${r.statusCode})');
    }
    if (r.statusCode != 200) {
      throw ApiException(r.statusCode, (j['error'] ?? 'त्रुटि').toString());
    }
    return j;
  }

  // ---- सुविधाजनक तरीके ----
  Future<ServerStatus> status() async => ServerStatus(await call('status'));
  Future<String> wake() async => (await call('wake'))['message'] ?? '';
  Future<String> sleep() async => (await call('sleep'))['message'] ?? '';
  Future<int> setIdle(int m) async =>
      (await call('set_idle', {'minutes': m}))['idle_stop_min'] ?? m;

  Future<ChatResult> chat(String text) async =>
      ChatResult(await call('chat', {'text': text}, const Duration(seconds: 150)));
  Future<ChatResult> regenerate() async =>
      ChatResult(await call('regenerate', {}, const Duration(seconds: 150)));

  Future<List<Msg>> history({int limit = 60, int? beforeId}) async {
    final j = await call('history',
        {'limit': limit, if (beforeId != null) 'before_id': beforeId});
    return (j['messages'] as List).map((e) => Msg.fromJson(e)).toList();
  }

  Future<void> deleteMessage(int id) => call('delete_message', {'id': id});
  Future<void> clearHistory() => call('clear_history');
  Future<Map<String, dynamic>> settingsGet() => call('settings_get');
  Future<void> settingsSet(Map<String, dynamic> patch) =>
      call('settings_set', patch);
}

class ServerStatus {
  final Map<String, dynamic> raw;
  ServerStatus(this.raw);

  String get status => (raw['status'] ?? 'offline').toString();
  String get desired => (raw['desired_state'] ?? 'sleep').toString();
  bool get online => raw['online'] == true;
  bool get busy => status == 'queued' || status == 'starting';
  int get idleMin => (raw['idle_stop_min'] as num?)?.toInt() ?? 10;
  double? get tps => (raw['tokens_per_sec'] as num?)?.toDouble();
  String? get lastError => raw['last_error'] as String?;
  String get kaggle => (raw['kaggle_status'] ?? '').toString();
  int get nudges => (raw['nudges'] as num?)?.toInt() ?? 0;
  DateTime? get wakeAt => DateTime.tryParse(raw['wake_at'] ?? '')?.toLocal();
  DateTime? get startedAt =>
      DateTime.tryParse(raw['started_at'] ?? '')?.toLocal();
  Map<String, dynamic>? get quota => raw['quota'] as Map<String, dynamic>?;
  double get usedH => (quota?['used_hours'] as num?)?.toDouble() ?? 0;
  double get totalH => (quota?['total_hours'] as num?)?.toDouble() ?? 30;
  DateTime? get refreshAt =>
      DateTime.tryParse(quota?['refresh_at'] ?? '')?.toLocal();

  String get label {
    if (online && desired == 'sleep') return 'सो रहा है…';
    switch (status) {
      case 'online':
        return 'जाग रहा है';
      case 'starting':
        return 'चालू हो रहा है';
      case 'queued':
        return 'GPU की कतार में';
      default:
        return 'सो रहा है';
    }
  }
}

class Msg {
  final int id;
  final String role;
  final String content;
  final DateTime? at;
  Msg(this.id, this.role, this.content, this.at);
  bool get mine => role == 'user';
  factory Msg.fromJson(Map<String, dynamic> j) => Msg(
      (j['id'] as num).toInt(),
      j['role'] as String,
      (j['content'] ?? '').toString(),
      DateTime.tryParse(j['created_at'] ?? '')?.toLocal());
}

class ChatResult {
  final Msg message;
  final double? tps;
  ChatResult(Map<String, dynamic> j)
      : message = Msg.fromJson(j['message']),
        tps = (j['tokens_per_sec'] as num?)?.toDouble();
}
