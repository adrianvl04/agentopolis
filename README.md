# 🏙️ Agentopolis

**Oficina virtual 3D en directo para Claude Code.** La sesión principal, **Iris**, reparte el trabajo entre subagentes, y tú ves quién está trabajando en qué, en tiempo real. Es una aplicación de Windows, y desde ella también puedes usar Claude Code.

![Agentopolis](docs/captura.png)

- 🧑‍💼 **Iris coordina**: delega en subagentes en paralelo solo cuando compensa. Lo trivial lo hace ella.
- 🪑 **Cada agente tiene su puesto**: va desde la mesa de Iris hasta su mesa, se sienta y teclea mientras trabaja.
- 📋 **Panel en directo**: *Agentes activos*, *Tareas en curso* con progreso, y registro de actividad.
- 🗂️ **Una pestaña por proyecto**: todas las conversaciones de una carpeta van juntas. Cambias de proyecto con un clic.
- ⌨️ **Claude Code completo dentro**: una terminal integrada con modos, modelos, `/resume`, permisos, planes y skills.
- 🎨 **Tu propia oficina**: la primera vez eliges nombre, logo y estilo.
- 🔒 **Local y sin puertos**: no hay servidor http. La página se carga del disco y los hooks hablan con la aplicación por una tubería de Windows que solo admite eventos visuales: desde fuera de la ventana no se puede escribir a Claude. La oficina no carga nada de internet; Claude Code se conecta a Anthropic como siempre.
- 🧩 Funciona con los agentes integrados de Claude Code y combina muy bien con [ECC](https://github.com/affaan-m/ECC), que añade más de 70 agentes especializados.

## Requisitos

- [Claude Code](https://claude.com/claude-code): CLI o extensión del IDE (VS Code, Antigravity, Cursor…).
- **Node.js 18+**, y **Git** en el PATH.
- **Windows 10/11 de 64 bits** con WebView2 (viene con Windows 11 y con Edge).

## Instalación

### Opción A: Claude Code en la terminal

```
/plugin marketplace add https://github.com/adrianvl04/agentopolis
/plugin install agentopolis@agentopolis
```

Recomendado, para tener los agentes especializados de ECC:

```
/plugin marketplace add https://github.com/affaan-m/ECC
/plugin install ecc@ecc
```

### Opción B: Claude Code dentro del IDE (donde `/plugin` no está disponible)

```bash
git clone https://github.com/adrianvl04/agentopolis.git
cd agentopolis
node scripts/install.js          # activa agentopolis + ECC (usa --no-ecc para solo agentopolis)
```

El script activa los plugins en `settings.json` y además los descarga e instala directamente, porque la extensión del IDE no siempre lo hace sola. Después, **cierra y vuelve a abrir el IDE**.

> Si tras reiniciar los agentes no aparecen ("Agent type not found"), ejecuta `node scripts/install.js --repair` y reinicia otra vez. Arregla los plugins que quedaron registrados pero sin archivos.
>
> La primera sesión con ECC puede pedirte que expliques qué vas a hacer antes del primer comando. Es su hook de seguridad *gateguard*, y Claude lo resuelve solo.

### La aplicación

Después de instalar el plugin, crea la aplicación (ocupa unos 9 MB):

```bash
node scripts/install-app.js
```

Descarga WebView2 SDK y `node-pty` con la versión fijada, compila la ventana con el compilador que trae Windows y crea accesos directos en el escritorio y en Inicio. Para actualizarla, cierra la oficina y ejecútalo otra vez.

## Uso

1. Abre **Oficina Virtual** desde el escritorio o Inicio, o escribe `/agentopolis:oficina` en el chat. La primera vez te pedirá [crear tu oficina](#tu-oficina).
2. Elige un proyecto, o añade su carpeta con **+ Proyecto**, y pulsa **Nueva conversación** o **Retomar otra**. Lo que hagas en el IDE también se ve en la escena mientras la aplicación esté abierta.
3. Pide algo con varias partes independientes, por ejemplo *"revisa la seguridad, mejora los tests y documenta la API"*, y mira cómo Iris reparte.

### Cosas que conviene saber

- Cada proyecto con una conversación abierta es un proceso oculto de Claude Code. Hay un máximo de 2 para no saturar el equipo. Los que llevan 15 minutos en reposo y no estás viendo se guardan solos, y se recuperan con **Seguir donde lo dejé**.
- Usa el Claude Code de tu extensión del IDE, con tu sesión. La primera vez en cada carpeta, Claude pregunta si confías en ella.
- No abras la misma conversación en el IDE y en la oficina a la vez.
- Al cerrar la ventana se cierra todo. Las conversaciones siguen disponibles en **Retomar otra**.
- Si algo falla, mira `~/.claude/agentopolis/app.log`.

## Personalizar

| Qué | Cómo |
|---|---|
| Nombres de los agentes | Copia `office/agents.json` a `~/.claude/agentopolis/agents.json` y edítalo. Se recarga en caliente. |
| Carpeta de datos | `AGENTOPOLIS_HOME` (por defecto `~/.claude/agentopolis`). |
| Quitar las reglas de Iris | `AGENTOPOLIS_NO_IRIS=1`. La oficina sigue funcionando. |
| Quitar un proyecto | La **×** de su pestaña. No borra nada del disco. |
| Nombre, lema, logo, estilo y color | El botón 🎨 de la cabecera (ver abajo). |
| Equipos, personajes y cada color por separado | `office.json` en tu carpeta de datos (ver abajo). Se recarga en caliente. |

Si cambias ficheros del propio plugin, vuelve a ejecutar `scripts/install-app.js`: la aplicación usa su copia.

### Tu oficina

La primera vez que abres la aplicación eliges:

- **Nombre y lema**: salen en la cabecera, en el cartel de la pared y en el título de la ventana.
- **Logo**: tus iniciales, una imagen (PNG, JPG, WebP o SVG) o una descripción, p. ej. «un faro azul con olas», que dibuja Claude. El dibujo usa tu cuenta de Claude Code, cuenta para tu límite de uso y solo envía esa descripción.
- **Estilo**: Clásico, Ámbar nocturno, Océano, Nórdico claro o Terracota, con tu propio color de acento si quieres.

Con **Ahora no** entras con el aspecto neutro y te lo vuelve a preguntar la próxima vez. Para cambiarlo después, pulsa 🎨. Todo se guarda solo en tu PC y se conserva al actualizar.

### Ajuste fino (`office.json`)

Lo que eliges se guarda en `office.json`, en tu carpeta de datos (`AGENTOPOLIS_HOME`, por defecto `~/.claude/agentopolis/`). Puedes editarlo para cambiar también los equipos, los personajes o un color concreto; la ventana 🎨 respeta lo que añadas. La página se recarga sola al guardar, sin perder la vista de la cámara.

Se aplica encima del estilo elegido (`office/styles.json`), que a su vez va encima de `office/office.json`:

- `brand` y `theme` se mezclan clave a clave. `theme.panel` y cada persona de `people` también se mezclan campo a campo: con `{ "people": { "Iris": { "shirt": "#f00" } } }` Iris conserva su rol y su accesorio.
- `teams` sustituye la lista entera.
- Lo que no pongas se hereda del estilo (Clásico si no eliges ninguno).
- Si el fichero está a medio guardar o mal formado, se ignora y se mantiene la última configuración buena.

| Sección | Para qué |
|---|---|
| `style` | `clasico`, `ambar`, `oceano`, `nordico` o `terracota`. |
| `brand` | `name`, `tagline`, `logo` (imagen incrustada, `data:image/png;base64,…`) y `wordmark`, opcional: el nombre partido para el cartel, p. ej. `["Sol", "Mar"]`, con un destello ✦ entre las partes. |
| `theme` | Colores de la escena (`floor`, `wall`, `wood`, `glass`, `accent`, `lanes`…), luces (`hemiLight`, `sunLight`), fuentes (`font`, `displayFont` y `fontsUrl`, que solo admite rutas locales como `/fonts/fonts.css`) y colores de los paneles (`panel`). |
| `teams` | Hasta 4 equipos `{ id, label, color, pod, types }`. Cada equipo ocupa la isla `pod` (0-3), con alfombra y letrero propios. Los agentes cuyo `subagent_type` está en `types` (vale con o sin el prefijo `ecc:`; el único comodín es `*-sufijo`, p. ej. `*-reviewer`) se sientan allí. Si su isla está llena, ocupan la mesa de un agente que ya terminó en un turno anterior y, si no, otra isla. |
| `people` | Por nombre (el de `agents.json`): `shirt`, `hair`, `skin`, `role` (se ve en la etiqueta y en el panel) y `accessory` (`gafas`, `auriculares`, `gorra`, `corbata` o `lazo`). |

Ejemplo mínimo:

```json
{ "style": "oceano", "brand": { "name": "Mi equipo", "tagline": "Oficina de agentes" } }
```

## Cómo funciona

```
Claude Code ──hooks──▶ office/hook.js ──tubería──▶ office/backend.js ◀──stdin/stdout──▶ Agentopolis.exe (WebView2 + Three.js)
                                                         └──terminal oculta──▶ claude.exe
```

- Los hooks del plugin (`hooks/hooks.json`) envían a la aplicación los eventos de sesión, peticiones, herramientas y subagentes que empiezan o terminan.
- Los hooks son **asíncronos** y nunca bloquean a Claude: si la aplicación está cerrada, salen en silencio.
- Al empezar cada sesión, un hook añade al contexto las reglas de trabajo de Iris (`office/iris.md`).

## Desinstalar

- En la terminal: `/plugin uninstall agentopolis@agentopolis`
- Desde el IDE: `node scripts/install.js --uninstall`
- La aplicación: borra `~/.claude/agentopolis/app` y los accesos directos «Oficina Virtual».

Tests: `node --test`

## Contribuir

¿Has mejorado algo? Abre un *pull request*: los pasos están en [CONTRIBUTING.md](CONTRIBUTING.md).
