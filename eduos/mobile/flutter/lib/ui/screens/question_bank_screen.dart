import 'package:flutter/material.dart';

import '../../app/app_scope.dart';
import '../../core/api_client.dart';
import '../../core/models.dart';
import '../widgets.dart';

const _kinds = {'mc': 'Multiple choice', 'short': 'Short answer', 'numeric': 'Number'};
const _status = {'draft': ('expected', 'Waiting for approval'), 'approved': ('present', 'Approved'), 'retired': ('absent', 'Retired')};
const _errors = {
  'independent_approver_required': 'Someone other than the author approves a question.',
  'assessment_bank_item_not_draft': 'Only questions waiting for approval can be approved.',
  'assessment_bank_item_already_retired': 'That question was already retired.',
};

/// LRN-05: the way in to the district question bank, for teachers,
/// principals and the superintendent (the server refuses everyone else).
class QuestionBankEntry extends StatelessWidget {
  const QuestionBankEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final role = AppScope.of(context).me?.role;
    if (!const {'teacher', 'principal', 'superintendent'}.contains(role)) return const SizedBox.shrink();
    return SectionCard(title: 'Question bank', children: [
      const Text('Questions the district shares for quizzes.'),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: () => QuestionBankScreen.open(context),
        icon: const Icon(Icons.quiz_outlined),
        label: const Text('Open the question bank'),
      ),
    ]);
  }
}

/// LRN-05: approved questions, your drafts and retired ones
/// (/api/assessment-bank/items). The superintendent approves another
/// person's question and retires one with a reason. Questions are written,
/// and added to quizzes, on the web.
class QuestionBankScreen extends StatefulWidget {
  const QuestionBankScreen({super.key});

  static Future<void> open(BuildContext context) => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => Scaffold(appBar: AppBar(title: const Text('Question bank')), body: const QuestionBankScreen()),
      ));

  @override
  State<QuestionBankScreen> createState() => _QuestionBankScreenState();
}

class _QuestionBankScreenState extends State<QuestionBankScreen> {
  Key _key = UniqueKey();
  String _pick = 'approved';
  bool _busy = false;

  Future<void> _post(String path, Map<String, Object?> body, String done) async {
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.post(path, body);
      if (!mounted) return;
      toast(context, done);
      setState(() => _key = UniqueKey());
    } on ApiException catch (e) {
      if (mounted) toast(context, _errors[e.error] ?? (e.isOffline ? 'You\'re offline. Nothing was changed.' : 'That didn\'t work.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _retire(Json q) async {
    final text = await promptText(context, title: 'Retire this question?', label: 'Reason', action: 'Retire');
    if (!mounted || text == null) return;
    await _post('/api/assessment-bank/items/${str(q['id'])}/retire', {'retire_reason': text}, 'Retired. Quizzes that use it keep their copy.');
  }

  String _answer(Json q) {
    final key = obj(q['answer_key']);
    final kind = str(q['kind']);
    if (kind == 'mc') {
      final choices = q['choices'] is List ? (q['choices'] as List).map((c) => '$c').toList() : <String>[];
      final i = key['index'] is int ? key['index'] as int : -1;
      return 'Answer: ${i >= 0 && i < choices.length ? choices[i] : '?'}';
    }
    if (kind == 'short') return 'Accepted: ${(key['accepted'] is List ? key['accepted'] as List : const []).join(', ')}';
    final tol = key['tolerance'];
    return 'Answer: ${key['value']}${tol is num && tol > 0 ? ' ± $tol' : ''}';
  }

  @override
  Widget build(BuildContext context) {
    final me = AppScope.of(context).me;
    final supt = me?.role == 'superintendent';
    return Loader<List<Json>>(
      key: _key,
      load: () async => objs((await AppScope.read(context).api.get('/api/assessment-bank/items?status=$_pick'))['data']),
      builder: (context, list, reload) => ListView(padding: const EdgeInsets.all(16), children: [
        SectionCard(children: [
          Semantics(header: true, child: Text('Question bank', style: Theme.of(context).textTheme.titleLarge)),
          const SizedBox(height: 4),
          const Text('Write questions and add approved ones to a quiz on the web.'),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _pick,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Which questions'),
            items: [
              const DropdownMenuItem(value: 'approved', child: Text('Approved')),
              DropdownMenuItem(value: 'draft', child: Text(supt ? 'Waiting for approval' : 'Your drafts')),
              DropdownMenuItem(value: 'retired', child: Text(supt ? 'Retired' : 'Your retired questions')),
            ],
            onChanged: (v) => setState(() {
              _pick = v ?? 'approved';
              _key = UniqueKey();
            }),
          ),
        ]),
        if (list.isEmpty) const SectionCard(children: [EmptyState('No questions here yet.')]),
        for (final q in list)
          Builder(builder: (context) {
            final (chip, chipText) = _status[str(q['status'])] ?? ('expected', str(q['status']));
            final points = (q['points'] as num?) ?? 0;
            return SectionCard(children: [
              Text(str(q['prompt']), style: Theme.of(context).textTheme.titleMedium),
              Text([
                _kinds[str(q['kind'])] ?? str(q['kind']),
                '${str(q['subject'])} grade ${str(q['grade_level'])}',
                '${points % 1 == 0 ? points.toInt() : points} pt${points == 1 ? '' : 's'}',
                if (q['choices'] is List) (q['choices'] as List).join(' / '),
                _answer(q),
              ].join(' · ')),
              if (str(q['retire_reason']).isNotEmpty) Text('Retired: ${str(q['retire_reason'])}'),
              Row(children: [
                StatusChip(chip, text: chipText),
                const Spacer(),
                if (supt && str(q['status']) == 'draft' && str(q['authored_by']) != (me?.userId ?? ''))
                  TextButton(
                    onPressed: _busy ? null : () => _post('/api/assessment-bank/items/${str(q['id'])}/approve', {}, 'Approved. Teachers can add it to quizzes now.'),
                    child: const Text('Approve'),
                  ),
                if (supt && str(q['status']) != 'retired')
                  TextButton(onPressed: _busy ? null : () => _retire(q), child: const Text('Retire')),
              ]),
            ]);
          }),
      ]),
    );
  }
}
