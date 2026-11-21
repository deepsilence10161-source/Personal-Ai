import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ai/main.dart';

void main() {
  testWidgets('पहली स्क्रीन बनती है', (tester) async {
    await tester.pumpWidget(const PersonalAiApp(ready: false));
    expect(find.text('पहली बार की सेटिंग'), findsOneWidget);
  });
}
