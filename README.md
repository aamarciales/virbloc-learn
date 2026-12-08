# Virbloc Learn

Laboratorio abierto para aprender Python, IA aplicada y diseño de agentes. Puedes leer el enunciado en inglés o español, escribir Python en el navegador y comprobar el resultado. Las rutas incluyen ejercicios de programación, preguntas de repaso y proyectos guiados. [Abrir Virbloc Learn](https://learn.virbloc.com)

## De dónde viene el curso

- **Bases de Python** sigue el curso *Python for AI* de Dave Ebbelaar, de Datalumina. Cada lección indica qué tramo del vídeo de YouTube ver y enlaza a la página correspondiente del manual. Mira hasta la marca indicada y vuelve al laboratorio para practicar. [Vídeo completo de 5 h 15 min](https://www.youtube.com/watch?v=ygXn5nV5qFc) · [Python Handbook](https://python.datalumina.com/)
- **IA aplicada y agentes** propone ejercicios de Virbloc Learn. Los cursos de Google Cloud en Google Skills sirven como material complementario sobre IA generativa y la creación de un primer agente con ADK. [Introduction to Generative AI](https://www.skills.google/course_templates/536) · [Build Your First Agent with Agent Development Kit](https://www.skills.google/course_templates/1563)
- **Laboratorio de agentes** también usa documentación pública para estudiar herramientas, coordinación y evaluación. [Building effective agents, de Anthropic](https://www.anthropic.com/research/building-effective-agents) · [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/) · [Model Context Protocol](https://modelcontextprotocol.io/docs/learn/architecture)

## Probarlo en tu equipo

Usa Node.js 22.12 o posterior. Desde la carpeta del repositorio, ejecuta estos comandos y abre la dirección local que muestra Wrangler.

```sh
npm ci
npm run dev
```

Puedes completar ejercicios como visitante. El navegador guarda tu avance en ese dispositivo. La instalación incluye el intérprete de Python y su biblioteca estándar para ejecutar los ejercicios.

## Cuentas y tutor opcionales

Si administras una instalación, crea tu propia aplicación en Clerk, activa el código de verificación por correo para registro e inicio de sesión y configura las siguientes variables del Worker. Durante el desarrollo, Wrangler lee las variables de un archivo local `.dev.vars`.

| Variable | Uso |
| --- | --- |
| `CLERK_ISSUER` | Origen HTTPS de la Frontend API de tu instancia Clerk. |
| `CLERK_PUBLISHABLE_KEY` | Clave pública de esa misma instancia. |
| `APP_ORIGIN` | Origen exacto de la web donde inicia sesión el alumno. |
| `TUTOR_VAULT_V1` | Secreto estable de 32 bytes aleatorios codificados en base64, usado para cifrar las claves de los alumnos. |
| `TUTOR_ADMIN_ID` | Identificador Clerk de la cuenta que puede emitir invitaciones patrocinadas. |
| `SPONSOR_OPENAI_KEY` | Secreto de OpenAI que cubre las preguntas de las invitaciones. |

Las sesiones verificadas sincronizan el progreso mediante Cloudflare Durable Objects. Desde **Tutor → Ajustes del tutor**, cada persona puede guardar o quitar su propia clave de OpenAI, Anthropic o Gemini. El servidor la cifra con AES-GCM y la usa para las consultas desde los dispositivos de esa cuenta. También se puede canjear una invitación con un número de preguntas asignado por el administrador.

En un despliegue, usa el almacén de secretos de Workers para `TUTOR_VAULT_V1` y `SPONSOR_OPENAI_KEY`. Conserva la clave de cifrado para poder leer las credenciales existentes. [Configuración de secretos de Workers](https://developers.cloudflare.com/workers/configuration/secrets/)

## Colaborar

Puedes sugerir una mejora en Issues o enviar un pull request desde tu fork. El repositorio incluye el catálogo general, el reproductor del curso, el tutor y las pruebas. Los cambios se revisan antes de incorporarlos. [Guía para contribuir](CONTRIBUTING.md) · [Abrir una propuesta](https://github.com/aamarciales/virbloc-learn/issues)

## Licencias

El código y los ejercicios originales de Virbloc Learn se distribuyen bajo la [licencia MIT](LICENSE). El diccionario adaptado conserva su [licencia CC BY-SA 4.0](content/dictionary.LICENSE). El vídeo, los manuales y los cursos enlazados pertenecen a sus autores y se consultan en sus sitios. [Créditos del laboratorio](https://learn.virbloc.com/credits.html)
