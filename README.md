# Virbloc Learn

[Read in Spanish · Leer en español](#español)

Learn Python, applied AI and agent design in English and Spanish. Run Python in the foundations track. In the 22 cases that follow, use a reading to choose an action, arrange a workflow and assess an AI proposal when the evidence changes.

**[Open Virbloc Learn](https://learn.virbloc.com)**. Choose **Sign in**, enter your email and use the code sent to your inbox. You can then pick up where you left off on another device. You can also practice as a guest.

### Report an error or contribute

Choose **Contribute** in a lesson to send a private report using your Virbloc Learn account. The course team reviews these under **Reports received** on Home. You can also open a public GitHub issue or submit an edit as a pull request. [Open an issue](https://github.com/aamarciales/virbloc-learn/issues/new) · [Contribution guide](CONTRIBUTING.md)

### What to study before each exercise

Choose Python foundations or start your own no-code project in week one. In each guided practice with options, write your first response and then compare it with the choices. Each of the 20 sessions pairs a video segment with a reading and practice. [Open the course workbook](https://learn.virbloc.com/guia.html)

In the applied path, learn about labels before classifying study notes, and about mean absolute error before assessing time estimates. In the agent path, study tool contracts, context and evaluations before using them in practice. [IBM classification](https://www.ibm.com/think/topics/classification-machine-learning) · [Machine Learning with Python](https://cognitiveclass.ai/courses/machine-learning-with-python) · [Claude Academy MCP course](https://academy.claude.com/courses/introduction-to-model-context-protocol)

Return to the same automation each week. Define the task, refine the instruction and required fields, test a usual and a boundary case, then add a missing value. Each case keeps its own table and prediction. The final check runs all three on your current rule. Prepared examples work immediately. Creating your own rule uses the AI connected to the tutor. [Start my project](https://learn.virbloc.com/?case=automation-studio&week=1)

### Course sources

- **Python foundations** follows *Python for AI* by Dave Ebbelaar at Datalumina. Each lesson links to the matching part of the handbook and a segment of the YouTube course. Watch up to the indicated time, then return to the lab to practice. [Full video, 5 h 15 min](https://www.youtube.com/watch?v=ygXn5nV5qFc) · [Python Handbook](https://python.datalumina.com/)
- **Applied AI and agents** includes original Virbloc Learn exercises. Google Cloud offers complementary courses on generative AI and building an agent with ADK. [Introduction to Generative AI](https://www.skills.google/course_templates/536) · [Build Your First Agent with Agent Development Kit](https://www.skills.google/course_templates/1563)
- **Agent design lab** draws on public documentation for tool use, coordination and evaluation. [Anthropic’s Building effective agents](https://www.anthropic.com/research/building-effective-agents) · [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/) · [Model Context Protocol](https://modelcontextprotocol.io/docs/learn/architecture)

The session-memory exercise includes the memory chapter from Dave Ebbelaar’s *How to Build Reliable AI Agents (without the hype)*. [Watch from 9:08 to 10:56](https://www.youtube.com/watch?v=T1Lowy1mnEg&t=548s)

### Run it locally

Use Node.js 22.12 or later. Run these commands in the repository and open the local address shown by Wrangler.

```sh
npm ci
npm run dev
```

Guest progress is saved in the browser on that device. The installation includes the Python interpreter and standard library used by the exercises.

### Optional accounts and tutor

To host your own installation, create a Clerk application and enable email verification codes for sign-up and sign-in. Wrangler reads these Worker settings from a local `.dev.vars` file during development.

| Variable | Purpose |
| --- | --- |
| `CLERK_ISSUER` | HTTPS origin of your Clerk Frontend API. |
| `CLERK_PUBLISHABLE_KEY` | Publishable key for the same Clerk instance. |
| `APP_ORIGIN` | Exact origin of the site where learners sign in. |
| `TUTOR_VAULT_V1` | Stable, random 32-byte secret encoded in base64 to encrypt learners’ API keys. |
| `TUTOR_ADMIN_ID` | Clerk ID of the account that reviews private reports and can issue sponsored tutor invitations. |
| `SPONSOR_OPENAI_KEY` | OpenAI secret that pays for sponsored questions. |

The **Administration** page is available to the configured course administrator. It shows signed-in learners, saved completions, active practice time, country, referring site and exercises with three unsuccessful checks. In the Clerk session token editor, add `email` with `{{user.primary_email_address}}` and `email_verified` with `{{user.email_verified}}` so the roster can display verified addresses. Time and attempt counts start when activity measurement is enabled. In **Tutor invitations**, the administrator can copy a pending code, check its usage or revoke access.

Signed-in learners sync progress through Cloudflare Durable Objects. In **Tutor → Tutor settings**, a learner can save or remove their own OpenAI, Anthropic or Gemini key. The server encrypts keys with AES-GCM and uses them for that account across devices. An invitation grants one account ongoing access to course questions. Up to five accounts can be sponsored at once. Codes never expire. An administrator can revoke access. The Worker ties each sponsored question to an exercise and checks its educational scope through the COURSE_GATE Workers AI binding. It permits six attempts per minute and one request at a time per sponsored account.

For a deployed instance, keep `TUTOR_VAULT_V1` and `SPONSOR_OPENAI_KEY` in Workers secrets. Retain the encryption secret to read existing credentials. [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

### Licenses

Original code and exercises are available under the [MIT license](LICENSE). The adapted dictionary is licensed under [CC BY-SA 4.0](content/dictionary.LICENSE). The linked videos, manuals and courses belong to their respective authors. [Course credits](https://learn.virbloc.com/credits.html)

## Español

Aprende Python, IA aplicada y diseño de agentes en inglés y español. En Fundamentos ejecutas Python. En los 22 casos siguientes, aplicas una lectura para elegir una acción, ordenar un flujo de trabajo y evaluar la propuesta de una IA cuando cambian los datos.

**[Entrar a Virbloc Learn](https://learn.virbloc.com)**. Selecciona **Iniciar sesión**, escribe tu correo y usa el código que recibas. Así puedes retomar tu avance en otro dispositivo. También puedes practicar como visitante.

### Avisar de un error o contribuir

Pulsa **Contribuir** en una lección para enviar un aviso privado con tu cuenta de Virbloc Learn. El equipo del curso puede leerlo en **Avisos recibidos**, al pie de Inicio. También puedes abrir un aviso público en GitHub o proponer una corrección mediante un *pull request*. [Abrir un issue](https://github.com/aamarciales/virbloc-learn/issues/new) · [Guía para contribuir](CONTRIBUTING.md#español)

### Qué estudiar antes de cada ejercicio

Elige Bases de Python o empieza tu proyecto sin código desde la primera semana. En cada práctica con opciones, escribe qué harías y después compara tu respuesta con las alternativas. Cada una de las 20 sesiones combina un tramo de vídeo, una lectura y una práctica. [Abrir el cuaderno del curso](https://learn.virbloc.com/guia.html)

En IA aplicada, estudias las etiquetas antes de clasificar apuntes y el error absoluto medio antes de evaluar estimaciones de tiempo. En agentes, estudias herramientas, contexto y evaluaciones antes de aplicarlos. [Clasificación en IBM](https://www.ibm.com/think/topics/classification-machine-learning) · [Machine Learning with Python](https://cognitiveclass.ai/courses/machine-learning-with-python) · [Curso de MCP de Claude Academy](https://academy.claude.com/courses/introduction-to-model-context-protocol)

Retoma la misma automatización cada semana. Define el encargo, afina la instrucción y los datos imprescindibles, prueba un caso habitual y otro al límite y añade un dato ausente. Cada caso conserva su tabla y su predicción. La comprobación final ejecuta los tres con tu regla actual. Puedes probar los ejemplos al entrar. Para crear tu regla se usa la IA del tutor. [Empezar mi proyecto](https://learn.virbloc.com/?case=automation-studio&week=1)

### De dónde viene el curso

- **Bases de Python** sigue el curso *Python for AI* de Dave Ebbelaar, de Datalumina. Cada lección indica qué tramo del vídeo de YouTube ver y enlaza a la página correspondiente del manual. Mira hasta la marca indicada y vuelve al laboratorio para practicar. [Vídeo completo de 5 h 15 min](https://www.youtube.com/watch?v=ygXn5nV5qFc) · [Python Handbook](https://python.datalumina.com/)
- **IA aplicada y agentes** propone ejercicios de Virbloc Learn. Los cursos de Google Cloud en Google Skills sirven como material complementario sobre IA generativa y la creación de un primer agente con ADK. [Introduction to Generative AI](https://www.skills.google/course_templates/536) · [Build Your First Agent with Agent Development Kit](https://www.skills.google/course_templates/1563)
- **Laboratorio de agentes** también usa documentación pública para estudiar herramientas, coordinación y evaluación. [Building effective agents, de Anthropic](https://www.anthropic.com/research/building-effective-agents) · [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/) · [Model Context Protocol](https://modelcontextprotocol.io/docs/learn/architecture)

El ejercicio de memoria del agente incluye el capítulo sobre memoria de *How to Build Reliable AI Agents (without the hype)*, de Dave Ebbelaar. [Ver de 9:08 a 10:56](https://www.youtube.com/watch?v=T1Lowy1mnEg&t=548s)

### Probarlo en tu equipo

Usa Node.js 22.12 o posterior. Desde la carpeta del repositorio, ejecuta estos comandos y abre la dirección local que muestra Wrangler.

```sh
npm ci
npm run dev
```

Puedes completar ejercicios como visitante. El navegador guarda tu avance en ese dispositivo. La instalación incluye el intérprete de Python y su biblioteca estándar para ejecutar los ejercicios.

### Cuentas y tutor opcionales

Si administras una instalación, crea tu propia aplicación en Clerk, activa el código de verificación por correo para registro e inicio de sesión y configura las siguientes variables del Worker. Durante el desarrollo, Wrangler lee las variables de un archivo local `.dev.vars`.

| Variable | Uso |
| --- | --- |
| `CLERK_ISSUER` | Origen HTTPS de la Frontend API de tu instancia Clerk. |
| `CLERK_PUBLISHABLE_KEY` | Clave pública de esa misma instancia. |
| `APP_ORIGIN` | Origen exacto de la web donde inicia sesión el alumno. |
| `TUTOR_VAULT_V1` | Secreto estable de 32 bytes aleatorios codificados en base64, usado para cifrar las claves de los alumnos. |
| `TUTOR_ADMIN_ID` | Identificador Clerk de la cuenta que revisa los avisos privados y puede emitir invitaciones patrocinadas. |
| `SPONSOR_OPENAI_KEY` | Secreto de OpenAI que cubre las preguntas de las invitaciones. |

La cuenta que administra el curso puede abrir **Administración** para consultar alumnos, actividades completadas, tiempo de práctica activa, país, sitio de procedencia y ejercicios con tres intentos incorrectos. En el editor de tokens de sesión de Clerk, configura `email` con `{{user.primary_email_address}}` y `email_verified` con `{{user.email_verified}}` para mostrar los correos verificados. El tiempo y los intentos empiezan a contarse al activar la medición. Desde **Invitaciones del tutor** puedes copiar un código pendiente, consultar su consumo o revocar el acceso.

Las sesiones verificadas sincronizan el progreso mediante Cloudflare Durable Objects. Desde **Tutor → Ajustes del tutor**, cada persona puede guardar o quitar su propia clave de OpenAI, Anthropic o Gemini. El servidor la cifra con AES-GCM y la usa para las consultas desde los dispositivos de esa cuenta. Una invitación activa el tutor del curso para una cuenta sin fecha de vencimiento ni cupo total. Hay cinco plazas patrocinadas a la vez. El administrador puede revocarlas. El Worker comprueba el ejercicio y usa el enlace COURSE_GATE de Workers AI para revisar el tema. Cada cuenta patrocinada puede enviar hasta seis intentos por minuto, con una consulta en curso a la vez.

En un despliegue, usa el almacén de secretos de Workers para `TUTOR_VAULT_V1` y `SPONSOR_OPENAI_KEY`. Conserva la clave de cifrado para poder leer las credenciales existentes. [Configuración de secretos de Workers](https://developers.cloudflare.com/workers/configuration/secrets/)

### Licencias

El código y los ejercicios originales de Virbloc Learn se distribuyen bajo la [licencia MIT](LICENSE). El diccionario adaptado conserva su [licencia CC BY-SA 4.0](content/dictionary.LICENSE). El vídeo, los manuales y los cursos enlazados pertenecen a sus autores y se consultan en sus sitios. [Créditos del laboratorio](https://learn.virbloc.com/credits.html)
