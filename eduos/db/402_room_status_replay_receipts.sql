-- SAFE-01: room status already uses the offline replay envelope in the app and
-- the existing room-status route. Let its receipt use that route name; the
-- other permitted receipt kinds and all authorization/incident checks stay put.
ALTER TABLE offline_replays
  DROP CONSTRAINT offline_replays_route_check,
  ADD CONSTRAINT offline_replays_route_check CHECK (route IN ('rollcall', 'checkin', 'attendance', 'room_status'));
