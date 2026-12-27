# Two ideas for one opening

MSW-15 · Collaborative production · 20 minutes · Fictional practice draft

Make a six-beat scene in which round A looks surprised just once and
square B gets two separate moments to shine. Keep the camera still.
A teacher can read each cue aloud. Use six numbered slips or dictate
the sequence one beat at a time. No screen, movement or recording needed.

## Work apart first

Give each contributor one brief. On separate slips, sketch or describe
the opening, the reaction and the return to rest. Label the slips only
by production role. Keep the originals unchanged.

- **Prop designer.** Open with B winking and holding a paper star.
  A reacts at beat 2. Choose when the star should disappear so the
  audience can see the wink. Explain the choice.
- **Effects designer.** Open with confetti around B. A reacts at beat 2.
  Choose when the paper should clear so B has a quiet moment. Explain
  the choice.

## Negotiate a third version

Swap briefs and explain the other contributor's intention before defending
your own. Both openings need B at beat 1. B must finish one effect and
return to neutral before starting another. Resetting A cannot free B.

On fresh slips, try each opening with the other idea later. Keep A's one
reaction across the change. Decide together which detail needs an uncluttered
opening. If you disagree, keep both trials and ask the teacher to compare
them. Leave the decision open if neither works.

Use a separate decision slip. Fill in the proposed opening, the other
cue's new beat, what each role kept, what changed and why. Each contributor
checks the description of their idea. Keep objections alongside the proposal.
No names, scores, accounts or submissions.

## Teacher comparison after the discussion

In [one possible joint draft](../mascot-double-cue.json), the wink comes
first so the paper star stands out. Confetti moves to beat 4 so it reads
as a celebration. The effects designer gives up the opening but gets the
last moment alone. Would the reverse order tell the same story?

1. B winks with the star. A rests.
2. A looks surprised while B keeps the pose.
3. B lowers the star, opens both eyes and rests. A stays surprised.
4. Confetti appears around B. A still looks surprised.
5. A relaxes. Only B has confetti.
6. All paper clears. Both are neutral.

From the checkout root, check the exact example locally with Bash and Node.
Compare the two draft source digests with the checksum and read the cue list.

```bash
(
  set -eu
  cd eduos/scripts
  echo '32144eb4f937973001516aa29964107c4519adeb19b316c700f098b2a656f56d  mascot-double-cue.json' | sha256sum -c -
  node verify-mascot-preview.js < mascot-double-cue.json
  node mascot-review-notes.js < mascot-double-cue.json
)
```

For a different trial, use a fresh local copy and keep the supplied example
intact. Validate the whole copy with both commands, then put its own
`sourceSha256` on the decision slip. Recheck after any edit. The example
checksum applies only to the supplied bytes.

The teacher compares both original briefs, the decision slip and the exact
candidate. Stop for a mismatch, harm, targeting, overlapping effects on
one actor, missing recovery or unresolved objections. Return revisions to
both roles. A structural pass grants no approval. Keep drafts offline and
outside real collaboration, portfolio and publishing systems. Independent
review and rights checks remain open.
