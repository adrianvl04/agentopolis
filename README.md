# 🏙️ Agentopolis

**Oficina virtual 3D en directo para Claude Code, Codex (ChatGPT) y Gemini CLI.** La sesión principal, **Iris**, reparte el trabajo entre subagentes, y tú ves quién está trabajando en qué, en tiempo real. Es una aplicación de Windows, y desde ella también puedes usar esos CLI.

![La ciudad, con una planta por proyecto](docs/captura.png)

![Una planta por dentro](docs/planta.png)

- 🧑‍💼 **Iris coordina**: delega en subagentes en paralelo solo cuando compensa. Lo trivial lo hace ella.
- 🏙️ **Una ciudad con tu edificio**: cada proyecto es una planta y General es el ático. Las ventanas encendidas indican quién trabaja, y una luz roja, que algo ha fallado. Una luz ámbar avisa de que alguien espera tu permiso. Con un clic entras.
- 🪑 **Cada agente tiene su puesto**: su pantalla y su etiqueta dicen si lee, busca, edita, ejecuta o consulta la web. Al terminar, lleva el resultado a Iris y se va al café. Si falla, se enciende una baliza roja en su mesa.
- ＋ **Encarga desde la escena**: pulsa **＋ Nueva tarea**, a Iris o la mesa central, escribe lo que quieres y ella se pone con ello.
- 👆 **Todo se abre con un clic**: cada persona, cada equipo y la pizarra tienen su ficha, con la tarea, el estado y el resultado.
- 📋 **Panel en directo**: *Agentes activos*, *Tareas en curso* con progreso, y registro de actividad.
- 🗂️ **Una pestaña por proyecto**: todas las conversaciones de una carpeta van juntas. Cambias de proyecto con un clic.
- ⌨️ **Tu CLI completo dentro**: una terminal integrada con Claude Code, Codex o Gemini, con sus modos, modelos, `/resume`, permisos y planes.
- 📌 **Ventana General** (opcional): le cuentas a Iris lo que necesitas y ella lo reparte. Los agentes lo hacen solos, a la vista, y tú decides qué se queda. Sirve para código y para carpetas con Word, Excel o PDF.
- 🤝 **Varios proveedores**: cada sesión se ve con su etiqueta (Claude, Codex o Gemini). Cada CLI usa su propia cuenta; la oficina no guarda ni ve credenciales.
- 🎨 **Tu propia oficina**: la primera vez eliges nombre, logo y estilo.
- 🔒 **Local y sin puertos**: no hay servidor http. La página se carga del disco y los hooks hablan con la aplicación por una tubería de Windows que solo admite eventos visuales: desde fuera de la ventana no se puede escribir a Claude. La oficina no carga nada de internet; Claude Code se conecta a Anthropic como siempre.
- 🧩 Funciona con los agentes integrados de Claude Code. Opcionalmente, combina con [ECC](https://github.com/affaan-m/ECC), un plugin de terceros que añade más de 70 agentes especializados.

## Requisitos

- Al menos uno de estos CLI, con tu propia cuenta:
  - [Claude Code](https://claude.com/claude-code): CLI o extensión del IDE (VS Code, Antigravity, Cursor…).
  - [Codex CLI](https://developers.openai.com/codex): `npm i -g @openai/codex`.
  - [Gemini CLI](https://geminicli.com): `npm i -g @google/gemini-cli`. Según su web, desde el 18 de junio de 2026 ya no admite cuentas gratuitas ni de Google One: hace falta una clave de API u otra cuenta.
- **Node.js 18+**, y **Git** en el PATH.
- **Windows 10/11 de 64 bits** con WebView2 (viene con Windows 11 y con Edge).

## Instalación

### Opción A: Claude Code en la terminal

```
/plugin marketplace add https://github.com/adrianvl04/agentopolis
/plugin install agentopolis@agentopolis
```

Opcional, para tener los agentes especializados de ECC (plugin de terceros):

```
/plugin marketplace add https://github.com/affaan-m/ECC
/plugin install ecc@ecc
```

### Opción B: Claude Code dentro del IDE (donde `/plugin` no está disponible)

```bash
git clone https://github.com/adrianvl04/agentopolis.git
cd agentopolis
node scripts/install.js              # activa agentopolis
node scripts/install.js --with-ecc   # opcional: además ECC, en una versión fijada (v2.2.3)
```

El script activa los plugins en `settings.json` y además los descarga e instala directamente, porque la extensión del IDE no siempre lo hace sola. Después, **cierra y vuelve a abrir el IDE**.

### Codex y Gemini

Desde la carpeta del repositorio clonado:

```bash
node scripts/install.js --codex    # añade los hooks a ~/.codex/hooks.json (o $CODEX_HOME)
node scripts/install.js --gemini   # añade los hooks a ~/.gemini/settings.json
```

Si ya los tenías de una versión anterior a la 1.1.0, ejecuta el comando otra vez para recibir los avisos de permiso. Solo añaden los hooks que avisan a la oficina, sin tocar los que ya tengas. Apuntan a `office/hook.js` de esa carpeta: no la borres. En Codex, abre `/hooks` y acéptalos la primera vez. Para quitarlos: `--uninstall-codex` o `--uninstall-gemini`.

- **Codex** tiene subagentes (`spawn_agent`): se ven igual que los de Claude.
- **Gemini** no avisa de los subagentes como tales: verás a Iris trabajando y, si usa un agente como `codebase_investigator`, ese puesto mientras dure. Sus hooks son síncronos, así que cada herramienta tarda unas décimas más.
- En Gemini, **Retomar otra** abre la conversación más reciente; para elegir otra, usa `/resume` dentro de Gemini.
- Las reglas de Iris (repartir trabajo) solo se añaden en Claude Code.

> Si tras reiniciar los agentes no aparecen ("Agent type not found"), ejecuta `node scripts/install.js --repair` y reinicia otra vez. Arregla los plugins que quedaron registrados pero sin archivos.
>
> La primera sesión con ECC puede pedirte que expliques qué vas a hacer antes del primer comando. Es su hook de seguridad *gateguard*, y Claude lo resuelve solo.

### La aplicación

Después de instalar el plugin, crea la aplicación (ocupa unos 9 MB):

```bash
node scripts/install-app.js
```

Descarga WebView2 SDK y `node-pty` con la versión fijada, compila la ventana con el compilador que trae Windows y crea accesos directos en el escritorio y en Inicio.

**Para actualizarla**, cierra la oficina y, en la carpeta del repositorio clonado:

```bash
git pull
node scripts/install-app.js
```

Tus proyectos, tareas y ajustes se conservan. Si no tienes la carpeta, clónala primero: `git clone https://github.com/adrianvl04/agentopolis.git`.

## Uso

1. Abre **Oficina Virtual** desde el escritorio o Inicio, o escribe `/agentopolis:oficina` en el chat. La primera vez te pedirá [crear tu oficina](#tu-oficina).
2. Elige un proyecto, o añade su carpeta con **+ Proyecto**, elige el CLI en **Abrir con** y pulsa **Nueva conversación** o **Retomar otra**. Lo que hagas en el IDE también se ve en la escena mientras la aplicación esté abierta.
3. Pide algo con varias partes independientes, en la terminal o con **＋ Nueva tarea**, por ejemplo *"revisa la seguridad, mejora los tests y documenta la API"*, y mira cómo Iris reparte.

### Cosas que conviene saber

- Cada proyecto con una conversación abierta es un proceso oculto del CLI. Hay un máximo de 2 para no saturar el equipo. Los que llevan 15 minutos en reposo y no estás viendo se guardan solos, y se recuperan con **Seguir donde lo dejé**.
- Usa el Claude Code de tu extensión del IDE, o el `codex`/`gemini` de tu PATH, con tu sesión. La primera vez en cada carpeta, el CLI pregunta si confías en ella.
- No abras la misma conversación en el IDE y en la oficina a la vez.
- Al cerrar la ventana se cierra todo. Las conversaciones siguen disponibles en **Retomar otra**.
- Si algo falla, mira `~/.claude/agentopolis/app.log`.

### Nueva tarea

Pulsa **＋ Nueva tarea** en la cabecera, o haz clic en Iris o en la mesa central. La ventana te dice adónde va el encargo:

- **En un proyecto**, se escribe en su terminal. Si no hay ninguna abierta, la oficina abre una. Si Iris está trabajando, tu tarea queda en cola y se envía sola cuando termina.
- **En General**, se lo pasa a Iris para que lo apunte. Los agentes no empiezan hasta que pulsas **Iniciar**.

La oficina solo envía por ti cuando la conversación está en reposo. Si el CLI espera un permiso o una respuesta, si tienes algo a medio escribir o si tarda más de 20 segundos en avisar de que está listo, el texto se queda en una franja sobre la terminal. Desde ahí puedes pegarlo y pulsar tú Intro, o descartarlo.

### Fichas, permisos y cámara

- **Ficha**: haz clic en una persona, en su etiqueta o en su tarjeta para ver su tarea, su estado y su resultado. También puedes pulsar la alfombra de un equipo o la pizarra. Se cierra con Esc.
- **Necesita tu permiso**: cuando un CLI te pide permiso o te hace una pregunta, el agente se pone en ámbar en la oficina, en su pestaña y en la ciudad. La ficha dice qué quiere usar. Contestas tú, en la terminal o en el IDE: la oficina nunca aprueba nada.
- **Límite conocido**: los CLI no avisan cuando concedes un permiso. Si apruebas en el IDE un comando largo, el aviso ámbar puede seguir hasta la siguiente acción de ese agente.
- **Cámara**: abajo a la derecha tienes acercar, alejar, centrar y enfocar lo que hayas elegido.

### La ciudad

Pulsa 🏙️ en la cabecera para salir a la ciudad y otra vez para volver. Entras en un proyecto con un clic en su planta, en su rótulo o en su pestaña. Mientras miras la ciudad, las conversaciones siguen en marcha.

- El edificio enseña hasta 10 proyectos: primero los que tienen actividad y después los más recientes. El resto sigue en las pestañas.
- Los coches solo circulan cuando alguien trabaja.
- La luz cambia con la hora de tu PC, en la ciudad y dentro de la oficina.
- La pizarra de cada planta muestra la tarea actual y los encargos del turno.
- Si Windows tiene desactivadas las animaciones, no hay paseos ni acercamientos.

## General: agentes que trabajan solos

Es opcional. Si no la usas, todo funciona como siempre: los agentes no empiezan hasta que pulsas **Iniciar**, también cada vez que abres la oficina.

1. Pulsa **General**. Abajo hablas con Iris, a la derecha están las tareas y en el centro ves a los agentes.
2. Cuéntale a Iris qué necesitas. Ella solo organiza: apunta tareas, te dice cómo van y pasa tus respuestas. No abre ni cambia ficheros, así que puedes seguir hablándole mientras los agentes trabajan.
3. Pulsa **Iniciar**. Las tareas se hacen de una en una. Si una espera tu respuesta, se pasa a la siguiente. Cuando están todas, lo que pidas después vuelve a esperar a **Iniciar**.

La primera vez que pidas algo de un proyecto, su tarea lleva un botón para **activarlo**. También se activan en **Ajustes**, donde eliges además la carpeta para proyectos nuevos. Si ya hay una carpeta con un nombre parecido al del proyecto nuevo, la oficina te pregunta antes de crearlo.

Hay dos tipos de tarea:

- **Consulta**, como «revisa si está hecho»: un agente mira una copia y te contesta en la tarjeta.
- **Cambio**: un agente hace el plan, otro lo ejecuta y otro lo revisa, con un máximo de 2 correcciones. Si falta un dato imprescindible, te lo pregunta.

Los agentes trabajan siempre en una copia. Lo que recibes depende de la carpeta:

| | Con git | Sin git |
|---|---|---|
| De dónde sale la copia | Del último commit: no incluye lo que tengas sin guardar en git | De los ficheros tal como están |
| Qué recibes | Una rama `oficina/…` | La lista de ficheros nuevos, cambiados y borrados, y **Abrir la copia** para verlos |
| Aceptar | **Integrar** la fusiona en tu rama actual; **Subir a GitHub** la sube y abre la página del pull request | **Guardar en mi carpeta**, que se puede **Deshacer** |
| Si has cambiado lo mismo mientras tanto | No se fusiona si hay conflicto | No se toca nada y te avisa |

Sin git se admiten carpetas de hasta 500 MB y 20.000 ficheros. No se copian los enlaces a otras carpetas, `node_modules` ni los entornos de Python. Los ficheros de OneDrive que solo estén en la nube se descargan.

**Pausar** acaba la tarea en marcha y no empieza otra. **Parar ahora** la interrumpe y conserva lo hecho para continuar después. La cola también se para tras 3 fallos seguidos.

### Quién piensa, quién ejecuta y quién revisa

En **Ajustes** eliges un CLI para cada papel y cuáles lo sustituyen. Si uno llega a su límite de uso, sigue el siguiente con el mismo plan y los mismos cambios. Cuando no queda ninguno, la cola se para. Solo salen los que tengas instalados.

Codex y Gemini son **experimentales** en la ventana General: están hechos según su documentación, pero sin probar con una cuenta real. Con ellos, Iris tampoco puede cambiar ficheros, pero sí leerlos; con Claude no tiene ninguna herramienta. Con Gemini, al ejecutar solo se aprueban cambios en ficheros, así que no puede pasar los tests.

### Antes de dejarlos solos

- **Gastan tu cuota.** No hay límite de tareas, y la cuota es la misma que usas a mano. Cada mensaje a Iris también gasta un poco.
- **La copia no es una jaula.** Claude trabaja en su modo automático, que bloquea acciones peligrosas, pero se ejecuta con tu usuario de Windows y puede llegar a otras carpetas y a internet. Se le deniegan `git push`, `git remote` y `gh`, y no lleva tus conectores, pero eso reduce el riesgo, no lo elimina.
- **Mira los cambios antes de aceptarlos.** En un Word, ábrelo: la revisión comprueba el contenido, no siempre el aspecto. La oficina avisa si tocan ficheros que otros programas ejecutan solos, como `.husky` o `.vscode`.
- Solo trabajan con la oficina abierta y el PC encendido y sin suspender.

## Personalizar

| Qué | Cómo |
|---|---|
| Nombres de los agentes | Copia `office/agents.json` a `~/.claude/agentopolis/agents.json` y edítalo. Se recarga en caliente. Para un CLI concreto, antepón su id: `"codex:explorer": "Vera"`. |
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

El logo es también el icono de la ventana y de los accesos directos. Hasta que elijas uno sale el neutro de Agentopolis.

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
Claude Code / Codex / Gemini ──hooks──▶ office/hook.js --provider=… ──tubería──▶ office/backend.js ◀──stdin/stdout──▶ Agentopolis.exe (WebView2 + Three.js)
                                                                                     └──terminal oculta──▶ claude / codex / gemini
```

- Los hooks del plugin (`hooks/hooks.json`) envían a la aplicación los eventos de sesión, peticiones, herramientas, permisos pendientes y subagentes que empiezan o terminan, con su resultado.
- Cada CLI tiene un adaptador en `office/providers/` que traduce sus eventos al formato de la oficina.
- Los hooks nunca bloquean al CLI: si la aplicación está cerrada, salen en silencio.
- Al empezar cada sesión, un hook añade al contexto las reglas de trabajo de Iris (`office/iris.md`).

## Seguridad y privacidad

- **Nada de tu cuenta**: la oficina no lee credenciales (`~/.claude/.credentials.json`, `~/.codex/auth.json`…). Cada CLI se conecta a su proveedor como siempre, con la cuenta de quien lo usa.
- **La oficina no manda nada fuera por su cuenta**: no hay servidor ni peticiones de red, salvo **Subir a GitHub** en la ventana General, cuando lo pulsas. La página solo carga archivos locales (CSP `default-src 'none'`).
- **Lo que se guarda, solo en tu PC** (`~/.claude/agentopolis/`): `state.json` con las salas recientes (primeros 400 caracteres de cada petición, hasta 1.500 de la última respuesta de Iris y del resultado de cada agente, descripciones de las tareas y rutas de los proyectos), `projects.json`, `office.json`, el nombre aleatorio de la tubería y, si usas la ventana General, `tasks.json` (tareas, planes, resúmenes y los últimos 100 mensajes con Iris), las copias de trabajo en `work/`, que se borran al entregar o quitar cada tarea, y lo que había antes de guardar en `backups/`, que se borra al deshacer o al quitar la tarea. Las salas inactivas se borran a las 12 horas.
- **Qué cambia el instalador**, siempre con copia `.bak-<fecha>` y escritura atómica:
  - `~/.claude/settings.json`: `extraKnownMarketplaces` y `enabledPlugins`.
  - `~/.claude/plugins/`: `known_marketplaces.json`, `installed_plugins.json`, el clon en `marketplaces/` y la copia en `cache/`.
  - Con `--codex` / `--gemini`: la clave `hooks` de `~/.codex/hooks.json` / `~/.gemini/settings.json`.
  - `install-app.js`: la aplicación en `~/.claude/agentopolis/app` y los accesos directos del escritorio y de Inicio.
- **Código de terceros**: ECC solo se instala con `--with-ecc` y en un commit fijado. WebView2 SDK y `node-pty` se descargan con versión y huella fijadas.

## Desinstalar

- En la terminal: `/plugin uninstall agentopolis@agentopolis`
- Desde el IDE: `node scripts/install.js --uninstall`
- Codex / Gemini: `node scripts/install.js --uninstall-codex` / `--uninstall-gemini`
- La aplicación: borra `~/.claude/agentopolis/app` y los accesos directos «Oficina Virtual».

Tests: `node --test`

## Contribuir

¿Has mejorado algo? Abre un *pull request*: los pasos están en [CONTRIBUTING.md](CONTRIBUTING.md).
