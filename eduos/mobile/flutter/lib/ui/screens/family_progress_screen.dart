import 'package:flutter/material.dart';

import 'family_child_view.dart';
import 'student_progress_screen.dart';
import 'student_schedule_screen.dart';

/// Parent App phase 3: Grades & progress for each linked child: the learner's
/// own Grades screen, asked for the chosen child (the server checks the link
/// and hides held-back grades).
class FamilyProgressScreen extends StatelessWidget {
  const FamilyProgressScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      FamilyChildView(builder: (context, id, name) => StudentProgressScreen(studentId: id, childName: name));
}

/// Parent App phase 4: the chosen child's week, from the learner's own Schedule
/// screen asked for that child (GET /api/learning/schedule?studentId=).
class FamilyScheduleScreen extends StatelessWidget {
  const FamilyScheduleScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      FamilyChildView(builder: (context, id, name) => StudentScheduleScreen(studentId: id, childName: name));
}
