# Avatar de partículas

## A.R.I.A: agente y búsqueda web

El proyecto consume `gorvet-agent-core` 0.2.0 como dependencia desde el tarball local generado por el proyecto del core. No modifica sus fuentes. Ejecuta `npm start` para iniciar el agente, Kokoro y Vite, o reutilizar los servicios locales que ya estén activos. La interfaz está en `http://127.0.0.1:5173`.

Copia `.envsample` a `.env` en esta carpeta, elige `ARIA_PROVIDER` y reinicia el agente después de cambiar el archivo. Las variables de entorno del proceso tienen prioridad.

- **Gemini** (`gemini`). Completa `GEMINI_API_KEY` y, si corresponde, `GEMINI_MODEL`. Puedes indicar otro archivo de credenciales con `GEMINI_ENV_FILE`.
- **ChatGPT** (`chatgpt`, Windows). Ejecuta `npm run chatgpt -- login` y autoriza el uso de tu plan en el navegador. Ejecuta `npm run chatgpt -- models` y copia un modelo autorizado a `CHATGPT_MODEL`. Consulta o retira la sesión con `npm run chatgpt -- status` o `npm run chatgpt -- logout`. Gavatar AI tiene una sesión OAuth propia, cifrada por Windows y guardada fuera del repositorio.
- **Claude** (`claude`). Completa `ANTHROPIC_API_KEY` y `CLAUDE_MODEL`. Si la clave de tu organización requiere un espacio de trabajo, indica su ID en `ANTHROPIC_WORKSPACE_ID`.

Moonshine transcribe el audio localmente. El agente envía el texto al proveedor seleccionado.

La herramienta de búsqueda se ofrece al core mediante el servidor MCP stdio local `agent/web-mcp.js`, con una lista explícita de herramientas permitidas. Usa resultados públicos de DuckDuckGo y, si no devuelve resultados utilizables, Bing RSS. Las fuentes que aparecen en pantalla proceden de la herramienta, no de enlaces inventados por el modelo. Se consultan extractos del buscador, no el contenido completo de las páginas.

Los eventos de tarea llegan al navegador como NDJSON. Las fuentes aparecen en cuanto están disponibles; el resumen se presenta y se reproduce con Kokoro. Una frase breve de espera se sintetiza en paralelo. Si la búsqueda se completó pero falla la síntesis del modelo, se conservan las fuentes y se informa de la respuesta parcial. La cancelación cierra la reproducción y transmite la señal a la tarea y al transporte.

Gemini, Claude y la búsqueda web usan PowerShell 7 para respetar la configuración de red de este equipo. ChatGPT usa el transporte del core. `ARIA_POWERSHELL` permite indicar otra ruta de PowerShell 7. La clave viaja al proceso por stdin; no aparece en argumentos ni archivos temporales. La adaptación elimina metadatos `$schema` al enviar declaraciones a Gemini sin modificar el core.

Servicios: Vite 5173, agente 8766, Kokoro 8765, todos en localhost. `ARIA_PYTHON` y `KOKORO_SOURCE` permiten localizar el entorno Python y los modelos. Se mantienen los requisitos Python del servicio Kokoro existente.

## Rostro y expresiones

Parpadeo con apariencia de la referencia de ojos cerrados, movimiento independiente de cejas y expresiones seleccionables en «Ajustar partículas». Las comisuras permanecen ancladas durante la apertura de mandíbula. Labios, mejillas y zona superior de la boca se coordinan con el audio. La flotación y los destellos se reducen en los rasgos para conservar mejor el parecido.

Las expresiones siguen siendo una aproximación artística por partículas. No se reconstruye una musculatura anatómica ni se reconocen fonemas exactos. La selección «Natural» responde al estado de escucha/habla; no infiere emociones reales.

Prueba visual interactiva basada en la imagen suministrada. Three.js dibuja una nube de puntos con profundidad aproximada, flotación y dispersión reversible. La imagen original se utiliza para muestrear la forma y el brillo de las partículas; no se presenta como una textura plana.

## Ejecutar

Desde esta carpeta:

```powershell
npm install
npm run dev
```

Abre la dirección local que indica Vite. Para generar la versión estática: `npm run build`.

## Controles

- Arrastrar o usar las flechas con el escenario enfocado: girar el rostro.
- Rueda: acercar o alejar.
- Flotación: movimiento individual de los puntos.
- Dispersión: separar y volver a reunir la nube.
- Profundidad: ajustar el relieve aproximado.
- Pausar: congelar el tiempo de animación.
- Ver referencia: comparar con la imagen original.
- Guardar imagen: descargar el fotograma actual en PNG.

Respeta la preferencia de movimiento reducido iniciando en pausa y sin giro automático. Todo se procesa localmente; la referencia no se envía a un servicio externo.

## Cómo se construye el rostro

El volumen no se dibuja a mano: `tools/build_head.py` lo calcula a partir de `public/reference-views.png` (vista frontal y de perfil) y escribe `public/head_pos.bin`, `public/head_attr.bin` y `public/head_meta.json`.

- Dos superficies. La **cara** es un semielipsoide cuya anchura sigue el contorno real de la mandíbula medido en la foto frontal y cuyo frente sigue la silueta del perfil. El **cráneo, pelo y cuello** son una elipse por fila (anchura de la silueta frontal, profundidad de la de perfil) que solo aparece donde la cara no la tapa. Frente y perfil se alinean por ojos, boca y oreja (`tools/head_common.py`).
- Nariz, órbitas, cejas, labios y barbilla son relieve localizado en la línea media, con el saliente medido en el perfil. No forman parte de la forma de la fila: si lo hicieran, darían anillos alrededor de la cara.
- Las fotos de `reference/` (frente, perfil, ¾, visemas, expresiones) son la fuente. `tools/prepare_references.py` reencuadra la frontal neutra y el perfil al marco que espera el generador y escribe `public/reference-views.png`; el par anterior queda en `reference/par-original.png`.
- Cada partícula guarda su normal; la luz se calcula en el shader, así el volumen se aprecia al girar.
- Cada partícula guarda también sus pesos de boca: labio superior, mandíbula y comisuras, más partículas interiores (dientes y lengua) que solo aparecen al abrir.

Para regenerar tras cambiar la imagen o los parámetros (necesita Python con `numpy` y `Pillow`):

```powershell
python tools/build_head.py
```

## Boca y voz

Voz predeterminada: Piper Daniela (modelo local de 114 MB), con Kokoro Dora seleccionable como respaldo. La escucha usa Moonshine Tiny Streaming en español mediante `local_asr.py`, en el servicio local de Python; el navegador entrega bloques PCM a `/api/asr/*` y solo la transcripción final pasa al agente. Los ocho archivos del modelo compatible ocupan unos 32 MB. No utiliza el motor WASM anterior ni envía el micrófono a Gemini. Se espera silencio sostenido para terminar el turno, aunque Moonshine cierre una frase antes.

Verificación reproducible: `python tools/verify_voice.py` valida los CRC32C publicados del modelo, transcripción en español, dos turnos consecutivos y síntesis explícita con Piper. El navegador también se comprobó con audio inyectado en un MediaStream y AudioWorklet; el micrófono físico requiere la prueba del usuario.

La boca solo sigue la voz cuando habla ella o en «Animar con mi voz»; mientras te escucha permanece quieta. En «Conversar con mi voz» ella se presenta, te escucha hasta que dejas de hablar y responde; para no oírse a sí misma espera antes de abrir el micrófono, adapta el umbral al ruido del cuarto y descarta lo que se parezca a lo que acaba de decir. Con altavoces abiertos funciona mejor con audífonos.

La mandíbula gira sobre una bisagra a la altura de la oreja. La forma de los labios sale del espectro de la voz, tanto con el micrófono como con Kokoro: el primer formante (250–1000 Hz) marca la abertura, el segundo (1–3,2 kHz) separa vocales anchas (E, I) de redondas (O, U) y el ruido por encima de 3,5 kHz marca S, F y SH. Pausar congela también la boca.

## Alcance

El rostro aproxima el volumen desde frente y perfil; el lado opuesto se duplica por simetría y el giro alcanza ±90°. El tono de cada partícula es único para todos los ángulos: `build_head.py` lo toma de la foto frontal o de la de perfil según la normal de la propia partícula. `head_views.bin` (frente, tres cuartos, perfil) ya no interviene en el shader: mezclar tres fotos por giro movía los ojos y la boca entre ángulos. Las fotos de tres cuartos y de expresiones se usan para comparar y para el parpadeo. La calibración sigue siendo aproximada. Incluye parpadeo y cejas; la sincronía de labios se estima del espectro, sin fonemas ni tiempos exactos. No incluye exportación de video con Remotion.

## Color y voz

- **Color:** «Ajustar partículas» → Color (Azul, Verde, Cian). Se recuerda entre sesiones. Las paletas mantienen bajos los canales no dominantes para que la suma aditiva de puntos sature hacia el color y no hacia el blanco.
- **Encuadre:** la cámara ortográfica parte de `zoom = 4.4` (cabeza y hombros con margen); la rueda llega de 2.8 a 7.
- **Forma de la boca al hablar:** el estimador compara los formantes con la media móvil de la voz que suena, no con valores fijos. Con valores fijos, Piper (F2 mediana ~1480 Hz, frente a ~1780 Hz de Kokoro) se leía como labios redondeados casi todo el tiempo.
- **Voces locales** (selector «Voz local», `models/piper/`): **Piper · México (Claude)** (`es_MX-claude-high`, neutra, por defecto cuando el modelo está instalado), Piper · Daniela (`es_AR`, argentina) y Kokoro · Dora con fonética latinoamericana (`es-419`: seseo y yeísmo; `KOKORO_ESPEAK_VOICE=es` vuelve a la castellana). `server.py` carga todas las voces Piper que encuentre y omite archivos de menos de 1 MB (descargas incompletas); `ARIA_DEFAULT_VOICE` fuerza la voz por defecto. Las únicas voces latinoamericanas de Piper son `es_MX-claude-high` y `es_MX-ald-medium` (≈63 MB cada una).
