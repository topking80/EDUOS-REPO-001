import 'dart:io';

import 'package:http/io_client.dart';

/// Connects the HTTP client the app uses (`package:http` over `dart:io`) to the
/// server that `quantum_safe_tls.mjs` starts: `<port> <certificate file>`.
Future<void> main(List<String> args) async {
  final client = IOClient(HttpClient(context: SecurityContext()..setTrustedCertificates(args[1])));
  try {
    final res = await client.get(Uri.parse('https://localhost:${args[0]}/'));
    if (res.statusCode != 200) throw HttpException('status ${res.statusCode}');
    stdout.writeln('Quantum-safe key exchange works with Dart ${Platform.version.split(' ').first}.');
  } catch (e) {
    stderr.writeln('The app cannot connect with the quantum-safe key exchange (Dart ${Platform.version.split(' ').first}): $e');
    exitCode = 1;
  } finally {
    client.close();
  }
}
