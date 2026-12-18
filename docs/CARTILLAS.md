# Cartillas adaptables por examen

La sección se llama **Exámenes**. El modo **Automático** genera solo las preguntas del cuadernillo (1–200), con bloques por curso. Elige entre seis, cuatro, tres, dos o una cartilla por A4 a una cara según el espacio real. Mantiene círculos de 3 puntos de radio y las ocho columnas del código. Para 50 preguntas en un curso caben seis cartillas por A4; encabezados largos o más cursos pueden necesitar otra distribución. La pantalla muestra el tamaño en milímetros, cantidad por hoja y hojas requeridas. **Previsualizar cartillas** permite ver y descargar el mismo PDF antes de imprimir.

El sistema guarda la geometría de las cartillas nuevas de los formatos Automático, Cuarto y Media. El QR firmado resuelve examen, diseño, versión del cuadernillo y cara. La lectura primero identifica y valida el QR, luego usa el diseño guardado para ubicar las marcas. Los diseños anteriores también se pueden leer: las versiones antiguas conservan su método de lectura y las cartillas nuevas identifican el código con dígitos impresos dentro de las burbujas.

Puedes generar las cartillas desde un borrador, con las claves pendientes. La impresión fija la estructura del examen. Completa las claves y valida el simulacro antes de importar respuestas.

Las plantillas pueden guardarse con **Áreas y cursos fijos**. Al reutilizarlas, el asistente pasa de Datos a Claves, limpia las respuestas anteriores y conserva preguntas, cursos, áreas, puntajes y versiones. El servidor también comprueba esa estructura al guardar un examen o editar su borrador.

Antes de enviar PDF o imágenes al lector, la vista previa permite comprobar cada archivo y excluir los defectuosos. El lote puede incluir varios exámenes, con el examen visible en cada cartilla y calificación. La confirmación valida las revisiones de todos ellos y guarda las notas en una sola transacción. El límite sigue siendo 100 **caras de cartilla**, no 100 hojas A4. Las cartillas pequeñas recortadas se colocan separadas sobre el cristal; el área física de captura puede seguir siendo A4.

Los apartados siguientes describen los formatos anteriores, que permanecen disponibles.

## Cartillas horizontales con identificación

Las cartillas nuevas incluyen el logo extraído del primer PDF de ejemplo de la academia, campos manuscritos para apellidos, nombres y área y ocho casillas para escribir el código. Debajo hay ocho columnas de diez círculos numerados del 0 al 9, con el dígito centrado y en gris tenue dentro de cada círculo. El código debe existir como una cadena de exactamente ocho dígitos en el padrón; no se eliminan ceros iniciales ni se rellenan códigos cortos automáticamente.

| Formato | Cartillas por hoja | Hoja física | Caras | Impresión |
|---|---:|---|---:|---|
| Cuarto de A4 horizontal | 4 | A4 horizontal | 2 por cartilla | Doble cara, borde corto por defecto |
| Media A4 horizontal | 2 | A4 vertical | 1 por cartilla | Una sola cara |

Ambas cartillas son horizontales. En media hoja, la hoja A4 completa es vertical y contiene una cartilla horizontal arriba y otra abajo. El PDF ya hace la imposición: imprime al 100%, sin ajustar y sin volver a activar varias páginas por hoja. La cantidad solicitada es de cartillas. Las posiciones sobrantes quedan vacías en frente y reverso.

Para cuarto se intercalan frente y reverso de cada grupo de cuatro. Borde corto refleja las columnas del reverso; borde largo refleja las filas, por ser una A4 horizontal. El PDF declara preferencias Duplex y PrintScaling, pero los controladores pueden ignorarlas: verifica el diálogo y prueba primero una hoja. Las líneas discontinuas son guías de corte; conserva los cuatro marcadores de cada cartilla. Los marcadores exteriores quedan a más de 5 mm del borde físico.

## Plantillas generales de práctica

Las plantillas **General · 15**, **General · 20**, **General · 30** y **General · 50 preguntas** están pensadas para prácticas sin distribución académica por área o curso. Al elegir una, el asistente omite el paso de cursos y áreas y pasa directamente a la configuración de claves. La cantidad de preguntas queda fijada por la plantilla; se pueden completar claves nuevas para cada examen.

La cartilla de estas plantillas solo solicita el código de estudiante y contiene las alternativas de respuesta. No muestra un selector de área ni encabezados de curso. Internamente se conserva el perfil técnico `GENERAL` para que calificación, CSV y OMR sigan usando el mismo flujo; no se solicita al alumno marcarlo. El puntaje inicial es 20 por correcta, 1.125 de descuento por incorrecta y 0 por blanco.

## Cursos y espacio

El generador coloca las preguntas en bloques con el nombre de su curso. Si un bloque continúa en otra columna o cara lo señala con «cont.». Evita fragmentos finales de una o dos preguntas cuando puede redistribuir el bloque. La misma definición usa el motor de calificación; el papel no cambia las reglas por área.

En la plantilla UNMSM de 120, cuarto distribuye 45 preguntas al frente y 75 al reverso. En la de 126, distribuye 45 al frente y 81 al reverso. Media A4 y Automático colocan las 126 en una sola cara y acomodan dos cartillas por hoja. Cada alumno se evalúa sobre las 100 preguntas de su área.

Cuarto y Media admiten hasta 126 preguntas y hasta cinco áreas de un carácter, o un único perfil general. Si los cursos requieren más espacio, elige Automático.

## Qué identifica cada elemento

- **Código marcado:** identifica al estudiante. Se exige exactamente una marca clara en cada columna. Las marcas dobles, dudosas o vacías no se adivinan.
- **Área marcada:** selecciona el perfil del examen. Debe existir y coincidir con el perfil registrado si ya está asignado. Un único perfil general no requiere marcar un área.
- **Nombres y área manuscritos:** permiten cotejar físicamente la hoja. No se usa OCR para interpretar escritura a mano.
- **QR firmado:** contiene versión del formato, un identificador aleatorio de cartilla, cara y firma. Vincula ambas caras al examen, versión del cuadernillo y revisión registrados en el servidor. No contiene nombres ni el código manuscrito. No es un enlace para abrir una página.
- **Marcadores:** permiten reconocer y corregir perspectiva y rotación; no son respuestas.

Cada cartilla es única. No fotocopies una sola para diferentes alumnos: sus QR iguales se detectarían como duplicados. Genera la cantidad requerida desde la aplicación.

## Lectura y revisión

Puedes cargar PDF de A4 completas con cuatro o dos cartillas, o fotografías de las cartillas ya recortadas. El lector separa los rectángulos por sus marcadores antes de normalizarlos, sin mezclar las esquinas entre alumnos. Una parte incompleta queda como incidencia. La bandeja de NAPS2 permite reunir hasta diez capturas; el lector admite hasta cien caras de cartilla por lote.

En cuarto, incluye frente y reverso en el mismo lote. Se agrupan por identificador único, sin depender del orden del archivo ni del nombre escrito. Si falta una cara, se solicita revisión y no se importa parcialmente el alumno.

Un código desconocido, incompleto o con varias marcas, un área inexistente o incompatible y las lecturas dudosas impiden confirmar el lote. La revisión conserva el área leída y ofrece las áreas del examen de cada cartilla. Puedes cotejar la imagen y corregir el código o el área. Se conservan las lecturas originales, sus densidades y la corrección auditada. Las notas solo se guardan al confirmar el lote. La firma, el examen, la versión y la protección frente a páginas ya importadas se comprueban en el servidor.

El formato A4 anterior personalizado sigue disponible y sus cartillas impresas siguen siendo válidas. Los nuevos diseños usan versiones geométricas independientes (Automático v6, Cuarto v7 y Media v8). Se siguen admitiendo Automático v5, Cuarto v3, Media v4 y cartillas v2; cada versión conserva su propio método de lectura y sus coordenadas.

## Estudiante identificado en pantalla

El lote, la previsualización de notas y la ventana Revisar muestran los apellidos, nombres y código del estudiante encontrado en el padrón del examen. El nombre se obtiene del código exacto leído o de una corrección confirmada; no de los nombres manuscritos ni de una coincidencia aproximada. Se conserva el nombre registrado al validar el examen cuando existe esa referencia histórica.

El estudiante puede identificarse aunque el área siga pendiente o falte el reverso. Ambas caras se relacionan por el QR firmado de la misma cartilla, no por el orden del escaneo. Mostrar el nombre no resuelve esas incidencias ni habilita la importación. Un código incompleto, desconocido o ajeno al examen queda sin estudiante identificado. Si editas el código, la pantalla retira el nombre anterior hasta confirmar la revisión y verificar el nuevo código.

Los nombres se consultan al abrir el lote, sin alterar sus lecturas originales ni crear notas. Esta visualización también está disponible para lotes anteriores y cartillas personalizadas.

## Lectura del código y revisión por columna

El código de ocho dígitos se reconoce por separado de las respuestas. Las etiquetas 0–9 se imprimen centradas dentro de cada burbuja en gris tenue, conservando la posición y el tamaño de la matriz original. El lector mide un anillo interior que evita el centro del número y el borde del círculo; calcula el contraste del papel en una zona lateral limpia. La apertura morfológica reduce los trazos finos de impresión sin descartar el relleno más amplio del lápiz. La densidad se compara con el papel cercano en escala de grises y una apertura pequeña elimina puntos aislados sin borrar los trazos de lápiz. Así, el dígito impreso o un punto en el centro no deberían interpretarse como una selección.

Se exige una única marca clara en cada una de las ocho columnas. La banda marcada debe tener suficiente cobertura; una señal tenue o parcial queda como incidencia para revisión y nunca se adivina el dígito más oscuro. Se conservan ceros iniciales, lecturas originales y densidades. En Revisar se muestran ocho casillas con el dígito leído o `?`, con el estado Sin marca, Revisar o Varias marcas. Coteja las dudas con la cartilla antes de confirmar.

Las coordenadas del código, los QR y la geometría de las plantillas no cambian; se pueden seguir utilizando las cartillas ya impresas. El análisis actualizado se aplica al procesar archivos nuevos; los lotes anteriores conservan sus lecturas registradas. Mantén 300 ppp en grises y rellena uniformemente el círculo, no solo el centro. La letra manuscrita en los recuadros no sustituye los círculos.

## Lectura del área

La lectura del área se mantiene en el disco interior, no en el anillo del código. El número de identidad se evalúa en un anillo interior para separar la impresión centrada del relleno del alumno. En las cartillas compactas esto conserva sensibilidad a marcas que cubren aproximadamente dos tercios del círculo, sin convertir la letra impresa en selección. El cambio es del lector: no modifica tamaño, coordenadas ni QR y permite utilizar cartillas ya impresas de cuarto y media hoja.

Marca una sola área con relleno uniforme. Las letras o dígitos impresos no cuentan como selección. La pantalla de revisión muestra la lectura original del área o Sin marca, Revisar marca tenue o incompleta o Varias marcas. Si no existe una única marca clara, el área queda pendiente de cotejo; no se deduce del código ni se elige por la opción más oscura. Un examen con un único perfil sigue asignándolo sin pedir una marca.

Puedes abrir y corregir un lote pendiente ya escaneado. El historial conserva la lectura original junto con la corrección.

## Respuestas: tolerancia a puntos y rellenos parciales

La lectura de alternativas se evalúa por separado del código y del área. El método `answer-fill-v2` mide el disco interior (80% del radio) en grises con contraste local y eliminación de ruido fino. Una alternativa necesita al menos 60% de cobertura firme de ese disco para aceptarse automáticamente. Hasta 30% se considera ruido o un punto insuficiente; por encima de 30%, sin alcanzar una marca firme, pasa a revisión, también con una segunda medida sensible a lápiz tenue. Una marca parcial significativa junto a una respuesta impide elegir automáticamente; dos rellenos firmes siguen siendo marca múltiple.

Los porcentajes describen el área interior analizada, no la oscuridad del lápiz ni una promesa de precisión universal. No se selecciona la alternativa más oscura para resolver ambigüedades. El alumno debe rellenar uniformemente, sin limitarse a un punto. Los umbrales del código y del área no cambian; las cartillas impresas siguen siendo compatibles. Los lotes guardados conservan su lectura anterior: procesa un lote nuevo para usar el criterio actualizado.

La pantalla pone el lote activo antes de Lotes recientes. El historial ocupa un selector compacto. Limpiar finalizados oculta por cuenta los lotes importados o fallidos y Restaurar lista revierte esa preferencia; archivos, notas, auditoría y detección de duplicados se conservan. Los lotes pendientes siguen visibles. Los intentos fallidos/cancelados del escáner tienen su propia limpieza, que conserva las capturas listas. PDF/imágenes y CSV están al final.

## Verificación y piloto

Las pruebas generan y rasterizan los PDF del generador, verifican los QR de cada posición del anverso/reverso, leen hojas completas, rellenan códigos con ceros iniciales y áreas, generan fotos JPEG con giro y perspectiva y recorren lector → revisión de identidad → confirmación de notas. También comprueban la carga anterior. Las regresiones de identificación rasterizan los dos formatos reales, prueban los diez dígitos en las ocho posiciones, rellenos interiores, lápiz gris, pequeños desplazamientos, JPEG, variación de papel e impresión y códigos con ceros iniciales. Las regresiones del área cubren las cinco letras y perfiles numéricos en los dos PDF, relleno centrado, lápiz gris, desplazamiento/JPEG, variación de papel e impresión, marcas dobles y tenues y el perfil único sin marca. Las marcas dobles o tenues y las columnas o áreas vacías bloquean la identificación automática.

Haz una prueba física antes de usar el formato compacto para un salón completo. La legibilidad real depende de impresora, papel, marcas y teléfono. Para grandes lotes sigue siendo preferible el escáner a 300 ppp; no actives filtros que borren trazos tenues.
