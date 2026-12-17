# Panel Princess

Panel Princess para crear y gestionar sockets de WhatsApp con Princess2. Cada socket tiene su propio proceso, perfil, base de datos y sesión.

## Ejecutar

Requisitos. Node.js 22 o posterior, Git y una máquina con salida WebSocket a WhatsApp. Para las funciones multimedia de Princess2 instala FFmpeg e ImageMagick.

```sh
git clone https://github.com/DevAlexzin/Princess2.git ../Princess2
cd ../Princess2
git checkout a327f17c4b353f972cc382341516d8f71cd9d88b
npm install --no-package-lock
cd ../pagina
export PANEL_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
npm start
```

Abre `http://127.0.0.1:3000` e ingresa el valor de `PANEL_TOKEN`. Usa una clave persistente de al menos 24 caracteres al configurar el servicio. Para acceso remoto usa un proxy HTTPS. El servidor escucha en localhost por defecto. Puedes configurar `HOST`, `PORT`, `PRINCESS_DIR` y `DATA_DIR`.

## Crear y vincular un socket

1. En **Mis sockets**, elige **Agregar socket** y sigue el asistente. En Gratis, el número vinculado se usa como propietario del socket nuevo.
2. En WhatsApp, abre **Dispositivos vinculados**. Escanea el QR o elige **Vincular con número de teléfono** para ingresar el código que aparece en el panel.
3. Si guardaste un enlace, usa **Consultar ID del canal** con un socket conectado.
4. Para editar un socket activo, detenlo, guarda los cambios y reinícialo con la misma sesión.

Cada socket nuevo se crea en el plan Gratis por defecto. En el asistente puedes buscar el código de país por nombre, abreviatura o prefijo internacional. En **Usuarios y planes → Tokens Premium**, el administrador puede emitir un token de un solo uso para una cuenta activa. El código completo se muestra una sola vez para compartirlo en privado. El cliente lo verifica en el paso 4 del asistente Premium y se canjea cuando se guarda el socket. En **Perfil → Resumen** se muestran los últimos caracteres y el estado de cada token. Los perfiles anteriores a la introducción de los planes conservan sus permisos Premium.

Gratis permite 10 intentos de descarga por socket al día, con reinicio a las 00:00 UTC. El límite se aplica en el proceso que ejecuta los comandos de WhatsApp y conserva el uso al reiniciar el socket. Los comandos marcados como Premium, los comandos NSFW y los comandos de IA y Blackbox se reservan para Premium. Premium conserva las reglas que Princess2 ya aplica a sus comandos. No hay un cupo diario adicional para ese plan.

La tienda muestra las duraciones y permite enviar solicitudes de Premium al administrador. El panel guarda las solicitudes, los reportes y las sugerencias en el directorio de datos. Conserva también el subdirectorio `premium-tokens` al migrar ese volumen. Todavía no procesa pagos ni genera facturas.

## Pruebas

Ejecuta `npm test` para comprobar las reglas de planes. Con `PRINCESS_DIR=/ruta/a/Princess2 npm test` se comprueba también que el adaptador genera procesos válidos con el checkout indicado.

## Navegación y cuentas

El menú superior abre las secciones del panel y el canal oficial. Tickets usa los reportes existentes: cada cliente ve sus propias solicitudes, y el administrador puede verlas todas. El chat está disponible para cuentas activas. Conserva los últimos 100 mensajes en `DATA_DIR/community.json` y permite al administrador retirar mensajes.

Al salir o cambiar de cuenta, el navegador puede recordar el nombre de usuario para volver a elegirlo. El selector no guarda contraseñas ni da acceso por sí solo. El administrador puede seguir creando, suspendiendo y renovando cuentas de cliente desde el panel.

## Datos

La configuración y la sesión de cada socket viven en `data/<id>/` o en el directorio definido en `DATA_DIR`. Conserva ese volumen entre despliegues y restringe su acceso. El panel no devuelve archivos de sesión a la interfaz. Los comandos de ejecución de código, modificación de archivos del host y exportación de credenciales quedan fuera del entorno gestionado por el panel. El adaptador se comprobó con la revisión de Princess2 indicada arriba.

## Conectar Vercel al servidor

Despliega este repositorio con la integración de GitHub de Vercel. Vercel sirve la carpeta `public`. El dominio de producción `pagina-public.vercel.app` llama a Render por HTTPS y el servidor autoriza ese origen mediante CORS. Las rutas reescritas quedan disponibles para otros despliegues de Vercel.

El origen HTTPS configurado es `https://pagina-dmiv.onrender.com`. Para usar otro servidor, actualiza el origen de la API en `public/app.js` y los destinos en `vercel.json`. Si cambia el dominio de Vercel, actualiza el origen autorizado en `server.mjs` y `public/app.js`. El servidor necesita acceso a WhatsApp y un volumen persistente para `DATA_DIR`. Configura `PANEL_TOKEN` únicamente en ese servidor. Su valor es la clave que introduces al iniciar sesión en el panel.

## Tiempo de conexión y gestión

Cada período de conexión dura 30 días desde que WhatsApp confirma la conexión. El plazo es fijo y se conserva al pausar, reconectar o reiniciar el servicio con almacenamiento persistente. Al vencer, se detiene el proceso. Volver a vincular después del vencimiento abre otro período. Los vencimientos ya guardados se respetan y los sockets sin fecha de vencimiento adquieren el plazo al conectarse de nuevo.

En **Mis sockets** aparecen primero los conectados. Cada fila tiene una opción **Eliminar** que pide confirmación antes de borrar el perfil y su sesión local. Editar un socket activo requiere detenerlo. Para quitar también el dispositivo de la cuenta de WhatsApp, usa **Dispositivos vinculados** en el teléfono.

## Render

Usa Node.js 22, `npm run build:render` como **Build Command** y `npm start` como **Start Command**. La compilación instala y comprueba Princess2 y Baileys en `.princess2`, que es la ruta predeterminada del servicio en Render. Si ya definiste `PRINCESS_DIR`, debe apuntar a `.princess2`. Configura `PANEL_TOKEN` en **Environment**.

## Registro, Turnstile y acceso externo

Configura estas variables en el servicio de Node.js (Render en el despliegue habitual). Guarda los secretos únicamente en la configuración del servicio.

| Variable | Valor |
| --- | --- |
| `PANEL_PUBLIC_ORIGIN` | Origen de la página a la que vuelve OAuth. Para el panel de Vercel, `https://pagina-public.vercel.app`. |
| `PANEL_AUTH_ORIGIN` | Origen HTTPS del servidor Node.js. Para Render, `https://pagina-dmiv.onrender.com`. Si la variable falta, se usa `RENDER_EXTERNAL_URL` cuando existe. |
| `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY` | Claves de un widget de Cloudflare Turnstile. Autoriza los hostnames desde los que se abre el panel. |
| `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` | Cliente OAuth web de Google. |
| `GITHUB_CLIENT_ID` y `GITHUB_CLIENT_SECRET` | OAuth App de GitHub. |

Registra estas URL de retorno exactas, sin barra final:

- Google: `https://pagina-dmiv.onrender.com/api/bots/auth/callback/google`
- GitHub: `https://pagina-dmiv.onrender.com/api/bots/auth/callback/github`

Usa el origen de tu servidor si es distinto. Si el servidor restringe la salida HTTPS, permite `challenges.cloudflare.com`, `oauth2.googleapis.com`, `openidconnect.googleapis.com`, `github.com` y `api.github.com`. El navegador necesita llegar también a `accounts.google.com` y `github.com` para autorizar el acceso.

El registro público requiere Turnstile. Las altas por usuario y contraseña o por proveedor obtienen un plan inicial de **1 socket gratis durante 30 días**. Google y GitHub crean cuentas independientes y usan el identificador del proveedor. Un correo o nombre coincidente no vincula una cuenta existente. El administrador puede atender solicitudes de acceso y gestionar los planes.

La cuenta `admin` conserva `PANEL_TOKEN`. La credencial válida sigue funcionando aunque Turnstile esté desactivado o no cargue. Los clientes existentes mantienen el acceso por contraseña y completan Turnstile cuando está configurado.

## Accesos para clientes

Entra con el usuario `admin` y usa `PANEL_TOKEN` como contraseña. En **Usuarios y planes** puedes crear cuentas con contraseña, días de acceso y un límite de sockets, renovar sus días, cambiar la contraseña o suspender y reactivar el acceso. Las renovaciones suman días al tiempo restante o, si ya venció, cuentan desde el momento de la renovación. La reactivación de una cuenta suspendida conserva su fecha de vencimiento.

Los clientes entran por la misma página con su usuario y contraseña. Solo pueden gestionar los sockets que crearon. Los perfiles que ya existían son del administrador. Cuando vence o se suspende un acceso, sus sockets se detienen y los perfiles quedan guardados. Después de renovar o reactivar, el cliente puede iniciar sus sockets de nuevo con su sesión guardada. El tiempo de conexión por socket sigue siendo independiente del acceso al panel.

Para vender cuentas, usa un servicio que se mantenga activo y monta un disco persistente para `DATA_DIR`. Ahí se guardan las cuentas, los vencimientos y las sesiones de WhatsApp. En Render Free, los procesos pueden dormirse y los datos locales pueden perderse al reiniciar o desplegar.

El perfil de un socket Gratis solo permite editar el nombre. Su pantalla **Gestionar** sirve para vincular WhatsApp y controlar la conexión. Para preparar un socket personalizado, elige **Premium** en **Mis sockets → Agregar socket**, verifica el token y selecciona **Guardar sin vincular** al final. Luego pulsa **Editar comandos** desde el perfil o la lista. Puedes revisar la vista previa antes de guardar y vincular WhatsApp más tarde. Si el socket ya está en marcha, reinícialo para aplicar los cambios.

## Venta de sockets personalizados

En **Tienda → Socket Premium → Solicitar diseño personalizado**, el comprador elige el plan Premium y envía los detalles del diseño al administrador. Se acuerda el pago por fuera del panel. El administrador puede luego entregar el diseño en **Tienda → Mis ventas**.

El acceso de vendedor cuesta **$10.07 USD** e incluye **5 entregas**. El usuario lo solicita en **Tienda → Vende sockets personalizados** y acuerda el pago con el administrador. Tras confirmar el pago, el administrador usa **Usuarios y planes → Activar vendedor con 5 sockets**. Cada entrega consume un lugar del cupo. El vendedor puede usar **Comprar cupo adicional** para pedir una cotización. Tras cobrarla, el administrador suma la cantidad comprada al cupo total en **Administrar vendedor**. Un cupo de 0 desactiva las entregas. El cupo de ventas es independiente del límite de sockets propios.

El vendedor indica el usuario del comprador, el precio acordado y el nombre del socket. Puede copiar la foto y las respuestas de un socket propio. El comprador encuentra la entrega en **Tienda → Mis entregas Premium**, pulsa **Preparar socket** e indica su número de propietario. El socket se guarda en la cuenta del comprador, sujeto al cupo de esa cuenta. El comprador puede vincular WhatsApp después.
