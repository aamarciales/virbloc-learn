# Contributing to Virbloc Learn

[Leer en español](#español)

## Suggest an improvement

Select **Contribute** next to **Practice** and sign in with your Virbloc Learn email. Describe what needs fixing and select **Send to the course team**. The team receives your report privately with the lesson already attached. To discuss a public lesson on GitHub, choose **Open a public issue on GitHub** in the same form. [Open an issue](https://github.com/aamarciales/virbloc-learn/issues/new)

## Submit a change

1. Select **Fork** on the repository to create a copy in your GitHub account.
2. Open the file in your copy, select the pencil to edit it, then choose **Commit changes** to save the edit on a branch.
3. Open a **Pull request** from your branch to `aamarciales/virbloc-learn` on `main`. Describe the change, the lesson it affects and how you tested it.
4. GitHub runs the project checks. The maintainer can discuss the proposal, request changes or merge it. Approved changes reach the course when the maintainer publishes the site.

## Where to edit

- **Lessons and translations.** Each file in `content/courses/` represents a track. English content is paired with its translation in `es`. Preserve lesson identifiers and the order of existing exercises so saved progress stays valid. Append new exercises at the end. In the Python track, `video` holds the start and end of the segment in seconds. For post-foundation cases, connect each decision, workflow and changed scenario to a specific reading section. Include a rationale in both languages.
- **Interface.** The course player, styles, credits and browser Python worker are in `src/`. Test navigation on desktop and mobile.
- **Tutor and sync.** The account, progress and tutor logic lives in `server/`. Use fictional records and your own test instance for account changes.
- **Sources.** Credit the author and link to the relevant page or timestamp. Use original material or material that can be redistributed. [Dictionary credits](src/credits.html)

Run these commands from the project root to test changes locally.

```sh
npm ci
npm test
npm run build
```

## Español

### Sugerir una mejora

Selecciona **Contribuir** junto a **Práctica** e inicia sesión con tu correo de Virbloc Learn. Describe qué habría que corregir y pulsa **Enviar al equipo del curso**. El equipo recibe tu aviso en privado con la lección ya identificada. Para comentar una lección pública en GitHub, elige **Abrir un aviso público en GitHub** en el mismo formulario. [Abrir un issue](https://github.com/aamarciales/virbloc-learn/issues/new)

### Enviar un cambio

1. Pulsa **Fork** en el repositorio para crear una copia en tu cuenta de GitHub.
2. Abre el archivo en tu copia, pulsa el lápiz para editarlo y usa **Commit changes** para guardar la edición en una rama.
3. Abre un **Pull request** desde tu rama hacia `main` de `aamarciales/virbloc-learn`. Explica qué cambiaste, a qué lección afecta y cómo lo probaste.
4. GitHub ejecuta las pruebas. El responsable puede comentar, pedir ajustes o incorporar el cambio. La mejora llega al curso cuando se publica la web.

### Dónde editar

- **Lecciones y traducciones.** Los archivos de `content/courses/` agrupan las lecciones por ruta. Cada lección incluye el texto en inglés y su versión en `es`. Conserva los identificadores de las lecciones y el orden de los ejercicios existentes para que las personas mantengan su avance. Añade ejercicios al final de la lección. En la ruta de Python, `video` contiene el inicio y el final del tramo de YouTube en segundos. En los casos posteriores a Fundamentos, vincula cada decisión, flujo y cambio de escenario con una sección de lectura. Explica el criterio en ambos idiomas.
- **Interfaz.** En `src/` están el reproductor, los estilos, los créditos y el proceso que ejecuta Python en el navegador. Prueba los cambios de navegación tanto en escritorio como en móvil.
- **Tutor y sincronización.** En `server/` están la verificación de la sesión, el almacén de progreso y los ajustes del tutor. Usa datos ficticios y una instancia propia para las pruebas de cuenta.
- **Fuentes.** Al incorporar otro recurso, enlaza al autor y a la página o al minuto pertinente. Usa ejemplos propios o material que permita su redistribución. La atribución del diccionario está en los [créditos](src/credits.html).

Antes de enviar el cambio, ejecuta lo siguiente desde la raíz del proyecto.

```sh
npm ci
npm test
npm run build
```

GitHub comprueba cada propuesta. El mantenimiento del sitio y su publicación quedan a cargo del responsable del proyecto.
