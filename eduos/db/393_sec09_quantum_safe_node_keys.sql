-- SEC-09 slice 3: a school node's signing and sealing keys are now pairs (the
-- older key and a quantum-safe one, joined by a dot), so both columns get longer.
-- Nodes enrolled before this keep their row, but must be revoked and enrol again.
ALTER TABLE eden_nodes DROP CONSTRAINT eden_nodes_sign_public_check;
ALTER TABLE eden_nodes DROP CONSTRAINT eden_nodes_box_public_check;
ALTER TABLE eden_nodes ADD CONSTRAINT eden_nodes_sign_public_check CHECK(length(sign_public) BETWEEN 40 AND 4000);
ALTER TABLE eden_nodes ADD CONSTRAINT eden_nodes_box_public_check CHECK(length(box_public) BETWEEN 40 AND 4000);
