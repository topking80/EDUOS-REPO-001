import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/models.dart';

/// One filter and its successfully loaded prefix. Append only after the entire
/// response checks out so a retry always requests the same offset.
class WorkPage {
  WorkPage({required this.center, this.domain, this.status = 'active', this.schoolId});

  static const limit = 50;
  final bool center;
  final String? domain;
  final String status;
  final String? schoolId;
  final rows = <Json>[];
  int? next = 0;
  bool legacy = false;

  String get path => Uri(
    path: center ? '/api/school-operations/command-center' : '/api/school-operations/$domain',
    queryParameters: {
      if (center && domain != null) 'domain': domain!,
      'status': status,
      'limit': '$limit',
      'offset': '$next',
    },
  ).toString();

  void append(Json response) {
    final data = response['data'];
    final raw = center ? obj(data)['work'] : data;
    final page = response['page'];
    final offset = next;
    if (raw is! List || offset == null) throw const FormatException();
    final old = !response.containsKey('page') && offset == 0;
    int? more;
    if (!old) {
      if (page is! Json || page['limit'] != limit || page['offset'] != offset ||
          page['returned'] != raw.length || raw.length > limit || !page.containsKey('nextOffset')) {
        throw const FormatException();
      }
      more = page['nextOffset'] as int?;
      if (more != null && (raw.length != limit || more != offset + limit)) throw const FormatException();
    }
    final ids = rows.map((row) => row['id']).toSet();
    final batch = <Json>[];
    for (final row in raw) {
      if (row is! Json || str(row['id']).isEmpty || !ids.add(row['id'])) throw const FormatException();
      if (schoolId != null && (row.containsKey('school_id') || (center && !old)) &&
          row['school_id'] != schoolId) {
        throw const FormatException();
      }
      final matches = status == 'active'
          ? row['status'] == 'open' || row['status'] == 'in_progress'
          : row['status'] == status;
      if (!matches || (domain != null && row['domain'] != domain)) {
        if (old) continue;
        throw const FormatException();
      }
      batch.add(row);
    }
    rows.addAll(batch);
    legacy = old;
    next = more;
  }
}

class WorkMore extends StatefulWidget {
  WorkMore(this.page, this.changed) : super(key: ObjectKey(page));
  final WorkPage page;
  final VoidCallback changed;

  @override
  State<WorkMore> createState() => _WorkMoreState();
}

class _WorkMoreState extends State<WorkMore> {
  bool loading = false;
  bool failed = false;

  Future<void> _more() async {
    if (loading) return;
    final app = AppScope.read(context);
    final scope = (app.me, app.currentContextMembershipId);
    setState(() { loading = true; failed = false; });
    try {
      final response = await app.api.get(widget.page.path);
      if (!mounted || scope != (app.me, app.currentContextMembershipId)) return;
      widget.page.append(response);
      widget.changed();
    } catch (_) {
      if (mounted) setState(() => failed = true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final page = widget.page;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Semantics(liveRegion: true, child: Text([
        '${page.rows.length} work items loaded.',
        if (page.legacy) 'List may be incomplete. Refresh after the server update.',
        if (failed) 'More work could not be loaded. Earlier items are still shown.',
      ].join(' '))),
      if (page.next != null)
        OutlinedButton(
          style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
          onPressed: loading ? null : _more,
          child: Text(loading ? 'Loading more work…' : failed ? 'Retry loading work' : 'Load more work'),
        ),
    ]);
  }
}
