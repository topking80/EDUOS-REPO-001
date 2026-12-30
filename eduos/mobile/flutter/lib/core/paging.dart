import 'api_client.dart';
import 'models.dart';

/// Follows `page.nextOffset` so a screen sees every row, 20 pages at most.
/// A server that sends no page information stops at [serverCap].
/// shortcut: offset pages can repeat or skip a row edited mid-load; Refresh reloads.
Future<({List<Json> rows, bool incomplete})> allPages(ApiClient api, Uri path, {int serverCap = 500}) async {
  final rows = <Json>[];
  var offset = 0;
  for (var page = 0; page < 20; page++) {
    final response = await api.get('${offset == 0 ? path : path.replace(queryParameters: {...path.queryParameters, 'offset': '$offset'})}');
    if (response['data'] is! List) throw const FormatException('Missing listings');
    rows.addAll(objs(response['data']));
    final next = obj(response['page'])['nextOffset'];
    if (next == null) return (rows: rows, incomplete: !response.containsKey('page') && rows.length >= serverCap);
    if (next is! int || next <= offset) throw const FormatException('Bad page');
    offset = next;
  }
  return (rows: rows, incomplete: true);
}
