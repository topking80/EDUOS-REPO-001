// Fixtures for semgrep/eduos-gates.yml (see semgrep/rule-fixtures/db/gates.sql).

// ruleid: eduos.web.wildcard-cors
app.use(cors({ origin: "*", credentials: false }));
// ok: eduos.web.wildcard-cors
app.use(cors({ origin: ["https://school.example"] }));

// ruleid: eduos.web.dynamic-code-execution
eval(source);
// ok: eduos.web.dynamic-code-execution
JSON.parse(source);
