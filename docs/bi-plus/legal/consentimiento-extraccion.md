# Autorización para extraer declaraciones con IA (versión 1, borrador)

Texto que el cliente acepta antes de subir una declaración tributaria para que Claude lea sus campos (tarea 05b-11). **Es un borrador redactado sin asesoramiento jurídico: debe revisarlo un abogado o el delegado de protección de datos de Sentidiño antes de usarlo con un cliente real.** Los datos entre corchetes están por rellenar o confirmar; los de Sentidiño Soluciones, S.L. ya constan.

## Por qué no es un «consentimiento» de los afectados

El cliente es el responsable del tratamiento y Sentidiño Soluciones su encargado (`docs/privacidad.md`). Una declaración (sobre todo los modelos 111, 115 y 190) lleva datos de terceros: trabajadores, profesionales y arrendadores. Esas personas no consienten nada aquí; el cliente ya trata sus datos para cumplir sus obligaciones tributarias (artículo 6.1.c del Reglamento General de Protección de Datos, RGPD).

Lo que hace falta legalmente es otra cosa:

1. **Autorización previa del responsable para que el encargado recurra a otro encargado** (Anthropic), que exige el artículo 28.2 y 28.4 del RGPD y recoge el artículo 33 de la Ley Orgánica 3/2018 (LOPDGDD).
2. **Información sobre la transferencia internacional** de datos a Estados Unidos (artículos 44 a 46 del RGPD).
3. **Una instrucción documentada** del responsable para este tratamiento concreto (artículo 28.3.a del RGPD).

Por eso el texto es una autorización e instrucción del cliente, firmada por quien puede obligarlo (administrador del cliente), y se guarda con su versión, fecha, usuario e IP.

## Texto en pantalla (se acepta una vez por cliente y por versión)

> **Autorización para leer declaraciones con inteligencia artificial**
>
> Para rellenar los campos de una declaración a partir del documento que subas, Sentidiño BI envía ese documento a Claude, un servicio de inteligencia artificial de Anthropic. Antes de activarlo, lee y acepta lo siguiente en nombre de **[razón social del cliente]**:
>
> 1. **Quién trata los datos.** Tu empresa es la responsable del tratamiento. **Sentidiño Soluciones, S.L.** (NIF B70555461, con domicilio en Calle Rey Abdullah, 5 Bajo, 15004 A Coruña) actúa como encargada, y Anthropic [entidad contratante y domicilio, a confirmar en el contrato vigente] como subencargada, solo para leer el documento y devolver sus campos.
> 2. **Qué se envía.** El documento que subas, completo. Puede contener datos personales de terceros (por ejemplo, NIF, nombre, retribuciones y retenciones de trabajadores, profesionales o arrendadores) y, en el modelo 190, datos sobre discapacidad o situación familiar, que son especialmente sensibles. Sube solo los documentos necesarios.
> 3. **Para qué.** Únicamente para extraer los campos de la declaración y que una persona de tu empresa o de tu asesoría los revise y confirme. Ninguna cifra se guarda ni se usa sin esa confirmación. No se toman decisiones automatizadas.
> 4. **Qué se conserva.** Sentidiño BI no guarda el documento: guarda los campos confirmados, quién los confirmó y una huella del fichero que no permite reconstruirlo. Anthropic conserva lo recibido [plazo y condiciones según su contrato vigente, a confirmar] y [no lo usa para entrenar sus modelos, a confirmar en sus condiciones comerciales vigentes].
> 5. **Dónde.** Anthropic puede tratar los datos en Estados Unidos. La transferencia se ampara en [mecanismo a confirmar: decisión de adecuación del Marco de Privacidad de Datos UE-EE. UU. o cláusulas contractuales tipo de la Comisión Europea].
> 6. **Tu responsabilidad.** Declaras que tu empresa tiene base legal para tratar los datos del documento y que ha informado a las personas afectadas conforme a los artículos 13 y 14 del RGPD.
> 7. **Alternativa y retirada.** Esta función es opcional: puedes introducir la declaración a mano sin enviar nada a Anthropic. Puedes retirar esta autorización cuando quieras en Ajustes > Privacidad; desde ese momento no se enviará ningún documento, sin afectar a lo ya confirmado.
> 8. **Derechos.** Las solicitudes de acceso, rectificación, supresión, oposición, limitación y portabilidad se dirigen a [correo de privacidad del cliente], con copia a [correo de privacidad de Sentidiño]. También puedes reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).
>
> ☐ Autorizo, en nombre de [razón social del cliente], a Sentidiño Soluciones a enviar a Anthropic los documentos que suban los usuarios autorizados para extraer sus campos, en las condiciones anteriores.

Botones: «Autorizar» y «Ahora no, lo introduciré a mano».

## Aviso breve en cada subida

> Este documento se enviará a Claude (Anthropic) para leer sus campos. No se guarda en Sentidiño BI. Revisa y confirma cada cifra antes de guardarla.

## Cláusula para el contrato de encargado (anexo)

> **Subencargado para la lectura de documentos.** El responsable autoriza de forma específica al encargado a recurrir a Anthropic [entidad contratante] como subencargado, con el único fin de extraer los campos de las declaraciones tributarias que el responsable decida subir. El encargado ha suscrito con el subencargado un contrato que le impone las mismas obligaciones de protección de datos que este contrato, conforme al artículo 28.4 del RGPD, y responde ante el responsable de su cumplimiento. El encargado informará al responsable, con [30] días de antelación, de cualquier cambio de subencargado, para que pueda oponerse. La autorización puede revocarse en cualquier momento desde la aplicación.

## Qué registra la aplicación

Por cada autorización: cliente, usuario, fecha y hora, IP, versión del texto y huella del texto aceptado. Por cada subida: usuario, fecha, tipo de modelo, huella del fichero y si se confirmaron los campos. Retirada: usuario y fecha. Un cambio en el texto es una versión nueva y pide aceptarlo otra vez.

## Antes de usarlo, Sentidiño tiene que

1. Hacerlo revisar por un abogado o su delegado de protección de datos.
2. Indicar los **correos de privacidad** de Sentidiño y del cliente. Los datos identificativos de Sentidiño ya constan: Sentidiño Soluciones, S.L., NIF B70555461, Calle Rey Abdullah, 5 Bajo, 15004 A Coruña.
3. Confirmar en el contrato vigente con Anthropic: entidad contratante, plazo de conservación, que los datos no se usan para entrenar y el mecanismo de transferencia internacional. Nada de esto se ha comprobado al redactar este borrador.
4. Firmar con Anthropic el acuerdo de tratamiento de datos e incluirla como subencargada en el contrato con cada cliente (`docs/privacidad.md` ya lo lista como pendiente).
5. Valorar si hace falta una evaluación de impacto (artículo 35 del RGPD) por tratar datos de discapacidad del modelo 190, y si conviene excluir ese modelo de la extracción automática.
6. Añadir este tratamiento al registro de actividades (artículo 30 del RGPD).
