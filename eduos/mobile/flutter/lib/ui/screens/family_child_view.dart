import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';

/// Parent App: shows one linked child at a time, with a picker when the parent
/// has more than one. The choice is shared by Grades and Schedule
/// (AppController.familyChild: memory only, cleared on sign-out and on an
/// education-context switch). The children come from GET /api/learning/progress,
/// which lists only the parent's own active links in the current context.
class FamilyChildView extends StatelessWidget {
  const FamilyChildView({super.key, required this.builder});

  /// Builds the chosen child's screen. Keyed on the child, so switching starts fresh.
  final Widget Function(BuildContext context, String studentId, String firstName) builder;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    return Loader<List<Json>>(
      load: () async => objs(obj((await app.api.get('/api/learning/progress'))['data'])['children']),
      builder: (context, kids, reload) {
        if (kids.isEmpty) return const Center(child: EmptyState('No children are linked to your account yet.'));
        return ValueListenableBuilder<String?>(
          valueListenable: app.familyChild,
          builder: (context, chosen, _) {
            final pick = kids.firstWhere((k) => str(k['id']) == chosen, orElse: () => kids.first);
            final id = str(pick['id']);
            return Column(children: [
              if (kids.length > 1)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  child: Semantics(
                    label: 'Choose a child',
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(children: [
                        for (final k in kids)
                          Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: ChoiceChip(
                              label: Text(str(k['name'])),
                              selected: str(k['id']) == id,
                              onSelected: (_) => app.familyChild.value = str(k['id']),
                            ),
                          ),
                      ]),
                    ),
                  ),
                ),
              Expanded(child: KeyedSubtree(key: ValueKey(id), child: builder(context, id, firstName(str(pick['name'], 'Your child'))))),
            ]);
          },
        );
      },
    );
  }
}
