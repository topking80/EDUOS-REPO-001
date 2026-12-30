-- APP-15: a write whose reply was lost can be sent again. Its Idempotency-Key is claimed in the same
-- transaction in offline_replays, as phones' queued writes already do, so the second copy writes nothing.
-- Both new routes are listed, so this and its companion migration can be applied in either order.
ALTER TABLE offline_replays
  DROP CONSTRAINT offline_replays_route_check,
  ADD CONSTRAINT offline_replays_route_check CHECK (route IN ('rollcall', 'checkin', 'attendance', 'room_status', 'part_movement', 'coverage_request'));
