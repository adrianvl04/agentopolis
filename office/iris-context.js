#!/usr/bin/env node
// Agentopolis: añade las reglas de Iris al contexto al empezar cada sesión.
// Desactívalo con la variable de entorno AGENTOPOLIS_NO_IRIS=1.
'use strict';

const fs = require('fs');
const path = require('path');

if (process.env.AGENTOPOLIS_NO_IRIS === '1') process.exit(0);

try {
  const rules = fs.readFileSync(path.join(__dirname, 'iris.md'), 'utf8');
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: rules }
  }));
} catch { /* sin reglas: no pasa nada */ }
process.exit(0);
