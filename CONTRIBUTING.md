# Cómo contribuir

Si detectaste un error en una lección, indica el título, el idioma y qué esperabas que ocurriera. Puedes incluir el enlace directo al ejercicio. [Abrir un issue](https://github.com/aamarciales/virbloc-learn/issues)

Para proponer un cambio, haz un fork, crea una rama y abre un pull request hacia `main`. Describe qué cambiaste y cómo lo probaste.

- **Lecciones y traducciones.** Los archivos de `content/courses/` agrupan las lecciones por ruta. Cada lección incluye el texto en inglés y su versión en `es`. Conserva los identificadores de las lecciones y el orden de los ejercicios existentes para que las personas mantengan su avance. Añade ejercicios al final de la lección. En la ruta de Python, `video` contiene el inicio y el final del tramo de YouTube en segundos.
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
