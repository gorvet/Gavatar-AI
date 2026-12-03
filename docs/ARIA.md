# ARIA

## Integración implementada

La aplicación en `prototype/` consume el tarball de Gorvet Agent Core como dependencia. Existe un servicio de agente separado, contexto `aria`, herramientas de archivos de texto y búsqueda web por MCP local. La interfaz muestra resultados y fuentes reales del buscador y reproduce resúmenes con Kokoro. Las credenciales de Gemini se reutilizan por autorización del usuario; no se hereda la sesión de ChatGPT del core.

Nombre visible elegido: **A.R.I.A**. Subtítulo: **Agente de Razonamiento e Inteligencia Adaptativa.** Se eliminó «Una presencia en suspensión». Se incorporaron parpadeo basado en referencia, cejas, expresiones y ajustes de labios/mejillas. La búsqueda es la primera conexión elegida; no hay un límite de tres conexiones.

Lo que sigue conserva la definición inicial. La activación permanente por nombre, nuevas conexiones y voz bidireccional de baja latencia siguen fuera de lo implementado. Conversar requiere activar el micrófono en la interfaz.

Definición inicial para convertir el avatar existente en una aplicación de agente. Las decisiones propuestas no equivalen a funcionalidades implementadas.

## Requisitos confirmados

- Nombre: **ARIA**. Aceptar «Aria» al transcribir la voz, sin distinguir mayúsculas.
- Usar Gorvet Agent Core como motor de ejecución.
- Conservar el rostro de partículas y el estilo visual existente.
- Recibir peticiones habladas, realizar tareas y presentar el resultado tanto en pantalla como por voz.
- Ejecutarse en Chrome y Firefox; verificar ambos navegadores antes de declarar compatibilidad.
- Integrar los mismos servicios que utiliza el usuario en ChatGPT cuando exista una conexión compatible.
- Mantener Gemini como proveedor inicial de IA y Kokoro como voz local. No habilitar facturación ni cambiar el proyecto de Google desde esta aplicación.

## Personalidad propuesta

ARIA es una asistente de trabajo cálida, directa y resolutiva. Habla en español natural, trata al usuario de tú y responde de forma breve. Pregunta cuando falta un dato que cambia la tarea; no interrumpe para confirmar pasos rutinarios. Distingue lo que ha comprobado de lo que supone y nunca afirma haber ejecutado una acción sin un resultado de herramienta que lo respalde.

La voz resume lo útil para actuar. La pantalla conserva los detalles, las fuentes y los archivos. No debe leer tablas largas ni URLs completas por defecto. Cuando el usuario pida más detalle, puede ampliar la explicación hablada o visual.

## Interacción propuesta

Ejemplo: «ARIA, búscame información sobre este tema y compárame las opciones».

1. Con la pestaña abierta, el usuario habilita la escucha.
2. Se reconoce la invocación «ARIA» y se recoge la petición hasta detectar el final del turno.
3. Se muestra la transcripción y se ejecuta la tarea a través del core.
4. Se muestra una actividad breve y veraz: buscar, consultar, preparar o completar.
5. Los resultados aparecen en el espacio de trabajo y ARIA pronuncia una síntesis.
6. El usuario puede continuar con «abre el segundo», «compáralos» o «guárdalo» usando el contexto de esa conversación.

La activación por nombre requiere una estrategia de reconocimiento. No se debe simular un detector de palabra de activación enviando audio continuamente a Gemini sin explicitar ese comportamiento. La primera integración puede conservar el inicio de conversación actual mientras se implementa y verifica la invocación por nombre. Escribir y pulsar para hablar siguen disponibles como alternativas.

La aplicación web no promete escuchar con el navegador cerrado ni mantener la captura cuando el sistema suspende la pestaña. El tratamiento de interrupciones debe cortar la reproducción y cancelar la ejecución cuando corresponda; cancelar no revierte acciones externas ya completadas.

## Presentación de resultados

El rostro mantiene su función de presencia. El contenido aparece en un espacio de trabajo relacionado con la tarea, usando el mismo lenguaje visual cian y oscuro, pero con texto legible y estable.

- Búsquedas: síntesis, enlaces y fuentes verificables.
- Comparaciones: tabla con criterios reales.
- Consultas a servicios: registros o documentos con acceso al original.
- Creación de archivos: vista previa cuando sea posible y descarga del archivo generado.
- Acciones: estado y resultado confirmado por la herramienta.

En móvil, los resultados tienen prioridad de lectura; el rostro puede reducirse. No convertir toda la pantalla en partículas ni sacrificar contraste para imitar un holograma. El contenido procedente de herramientas debe tratarse como datos; no ejecutar HTML o JavaScript generado sin una representación controlada.

Proponer un contrato estructurado de resultado de la aplicación: resumen hablado, contenido visual, fuentes, archivos y estado. El contenido visual debe representar resultados reales de herramientas, no una descripción de lo que el agente planea hacer.

## Integración con el core

Repositorio localizado: `D:/work/Gorvet Agent Core`, versión declarada 0.2.0.

La documentación de reutilización indica consumir el tarball instalable mediante la API pública. No copiar sus fuentes ni modificar su implementación para construir ARIA.

- Crear un contexto de aplicación independiente con `appId: 'aria'`.
- Configurar identidad, instrucciones, herramientas, modelo y política desde esta aplicación.
- Mantener sesiones y archivos de ARIA separados de las demostraciones y de otras aplicaciones.
- Incorporar un servicio Node.js que consuma el paquete del core y exponga tareas y eventos a la interfaz.
- Mantener Kokoro en el servicio Python existente; el navegador reproduce su audio para animar el rostro.
- Adaptar la entrada de voz al core: los adaptadores actuales documentados son de texto. No asumir que admiten audio nativo por usar Gemini.
- Enviar eventos de actividad saneados a la interfaz; conservar errores útiles y cancelación sin mostrar credenciales.
- Usar herramientas reales para buscar, consultar o crear. Un modelo conversacional solo no proporciona esas capacidades.

Las claves permanecen en el servidor. La autorización previa para reutilizar la clave de Gemini no concede acceso automático a cuentas de correo, calendarios u otros servicios.

## Complementos y conexiones

El core documenta MCP por stdio y Streamable HTTP, con herramientas permitidas por servidor y asignación por agente. La aplicación debe preparar cada conexión y su autorización.

Los complementos, herramientas internas y sesiones privadas de ChatGPT/Codex no se transfieren automáticamente. Para reutilizar un servicio se necesita una API accesible o un servidor MCP compatible, sus permisos y, cuando corresponda, una autorización propia para ARIA.

La compatibilidad se comprueba por servicio. No presentar «conectado» porque ese servicio funcione dentro de este chat. Lista inicial de servicios: pendiente de la elección del usuario.

## Capacidades iniciales propuestas

1. Conversar con contexto durante la sesión y responder con Kokoro.
2. Buscar información mediante una integración de búsqueda elegida y devolver fuentes.
3. Presentar resúmenes y comparaciones en el espacio de trabajo.
4. Crear y recuperar archivos en el espacio propio de ARIA.
5. Añadir los primeros servicios elegidos por el usuario y verificar tareas concretas de cada uno.

Las capacidades disponibles deben reflejar las herramientas realmente configuradas. Memoria duradera, acciones en cuentas externas y control de otras aplicaciones necesitan decisiones específicas; no se dan por incluidos al conectar el core.

## Próximas decisiones

- Aprobar o ajustar la personalidad propuesta.
- Elegir hasta tres conexiones prioritarias.
- Decidir si «ARIA» activa una escucha persistente local o se reconoce dentro de una conversación iniciada por el usuario.
- Determinar qué información debe conservar entre sesiones.

## Evidencia consultada

- Core: `README.md`, `package.json`, `docs/REUTILIZACION.md`, `docs/MCP.md`, `examples/minimal-app/app.js`, `src/index.js` y `src/observability/events.js`.
- Avatar: `prototype/README.md`, `prototype/package.json` y servicio de voz existente.

Se verificó la disponibilidad documentada de las APIs de integración. Esta definición no demuestra una integración ejecutada ni compatibilidad probada de voz en los dos navegadores.
