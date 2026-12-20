# Cómo proponer mejoras

¡Gracias por querer mejorar Agentopolis! Las mejoras llegan como *pull request* y el mantenedor decide si se incorporan.

1. Haz un **fork** del repositorio (botón «Fork» en GitHub) y clónalo.
2. Crea una rama para tu cambio: `git checkout -b mejora/lo-que-sea`.
3. Haz el cambio y comprueba que los tests pasan: `node --test`.
4. Si tocas la oficina, pruébala de verdad: cierra la Oficina Virtual, ejecuta `node scripts/install-app.js` y ábrela.
5. Sube tu rama a tu fork y abre un **pull request** contra `main`. Explica qué cambia y por qué, y añade una captura si es algo visual.

## Normas

- **Nada personal en el repositorio**: ni nombres de oficinas o marcas reales, ni logos, rutas de tu PC, correos o claves. Cada persona crea su oficina la primera vez que la abre, y eso se guarda en `~/.claude/agentopolis/office.json`, fuera del repositorio.
- Mensajes de commit con el formato `tipo: descripción` (`feat`, `fix`, `docs`, `refactor`, `test`, `chore`).
- Cambios pequeños y centrados en una sola cosa se revisan antes.

Solo el mantenedor puede fusionar en `main`. Que un pull request no se acepte, o se pidan cambios, no es nada personal.
