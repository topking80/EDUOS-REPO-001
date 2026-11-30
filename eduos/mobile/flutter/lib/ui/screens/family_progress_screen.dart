import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../widgets.dart';
import 'student_progress_screen.dart';

/// Parent App phase 3: Grades & progress for each linked child.
/// GET /api/learning/progress (no studentId) lists the parent's linked children;
/// the chosen child's grades come from the learner's own Grades screen, asked for
/// that child (the server checks the link and hides held-back grades).
class FamilyProgressScreen extends StatefulWidget {
  const FamilyProgressScreen({super.key});

  @override
  State<FamilyProgressScreen> createState() => _FamilyProgressScreenState();
}

class _FamilyProgressScreenState extends State<FamilyProgressScreen> {
  String? _child;

  @override
  Widget build(BuildContext context) => Loader<List<Json>>(
        load: () async => objs(obj((await AppScope.read(context).api.get('/api/learning/progress'))['data'])['children']),
        builder: (context, kids, reload) {
          if (kids.isEmpty) return const Center(child: EmptyState('No children are linked to your account yet.'));
          final pick = kids.firstWhere((k) => str(k['id']) == _child, orElse: () => kids.first);
          final id = str(pick['id']), name = str(pick['name'], 'Your child');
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
                            onSelected: (_) => setState(() => _child = str(k['id'])),
                          ),
                        ),
                    ]),
                  ),
                ),
              ),
            Expanded(child: StudentProgressScreen(key: ValueKey(id), studentId: id, childName: firstName(name))),
          ]);
        },
      );
}
