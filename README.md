# en3partesMailing

Herramienta interna de EN3PARTES para gestionar contactos y enviar campañas de mail.

## Qué hace

- **Contactos guardados en PostgreSQL.** El Excel se importa una sola vez. Si después importás otro, los mails que ya existen se actualizan y no se duplican.
- **Etiquetas** para separar contactos (clientes, prospectos, rubro, año, etc.). Se asignan al importar, una por una o a varios contactos a la vez.
- **Bajas**: un contacto dado de baja nunca recibe mails.
- **Editor de campañas** con asunto, cuerpo, variables (`{{usuario}}`, `{{razon_social}}`…), formato simple y vista previa en vivo.
- **Destinatarios por filtro**: por etiquetas, sin repetir a quien ya recibió un mail (alguna vez o en los últimos N días) y con un máximo por envío.
- **Imágenes** en el mail: se suben desde el editor, se achican solas y pueden llevar a un enlace al tocarlas.
- **Mail de prueba** antes de enviar.
- **Historial** de campañas, con el resultado de cada mail y la opción de reutilizar un mensaje.

## Puesta en marcha

1. Creá una base PostgreSQL (por ejemplo en Render, Neon o Supabase) y copiá la cadena de conexión.
2. Copiá `.env.example` como `.env` y completalo. En Render, cargá las mismas variables en *Environment*.
3. Instalá dependencias y arrancá:

```bash
npm install
npm start
```

Las tablas se crean solas al arrancar.

### Variables de entorno

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | Sí | Conexión a PostgreSQL |
| `DATABASE_SSL` | No | `false` para una base local sin SSL (por defecto usa SSL) |
| `LOGIN_USER` / `LOGIN_PASS` | Sí | Usuario y contraseña del panel |
| `SESSION_SECRET` | Sí en producción | Secreto largo y aleatorio para las cookies de sesión |
| `GMAIL_USER` / `GMAIL_PASS` | Sí para enviar | Cuenta de Gmail y contraseña de aplicación |
| `MAIL_FROM_NAME` | No | Nombre del remitente (por defecto `EN3PARTES`) |
| `PUBLIC_URL` | No | Dirección pública del sitio (ej. `https://tu-app.onrender.com`), usada en las imágenes de los mails. Si no está, se toma del pedido |
| `NODE_ENV` | En producción | `production` activa cookies seguras y exige `SESSION_SECRET` |

## Formato del cuerpo del mail

```
Hola {{usuario|cliente}},

Texto normal. **Esto va en negrita.**

[Ver catálogo](https://drive.google.com/...)

- Item de lista
- Otro item

[![Mochila|280](/img/...)](https://en3partes.com/mochila) [![Taza|280](/img/...)](https://en3partes.com/taza)
```

- `{{usuario}}`, `{{razon_social}}`, `{{email}}`, `{{telefono}}` se reemplazan por los datos de cada contacto.
- `{{campo|alternativo}}` usa el texto alternativo cuando el campo está vacío.
- `![Descripción|280](/img/...)` es una imagen de 280 px de ancho; envuelta en `[...](https://...)` se vuelve un enlace. Varias en la misma línea quedan lado a lado si entran en los 600 px del mail. El botón **imagen** del editor arma esto solo.
- Todo lo demás se envía como texto: no se puede inyectar HTML.

## Tests

```bash
npm test
```
