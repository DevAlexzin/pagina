# Panel Princess

Panel privado para crear perfiles de Princess2 con nombre, número del owner, foto y canal de WhatsApp. Cada perfil tiene su propio proceso, base de datos y sesión de WhatsApp.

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

## Crear y vincular un bot

1. Guarda el perfil del bot. El número del owner da permisos de dueño. El número de vinculación es el de la cuenta desde la que responderá el bot.
2. Escribe el número de vinculación y solicita el código. En el teléfono, abre **Dispositivos vinculados** y selecciona **Vincular con número de teléfono**.
3. Si guardaste un enlace de canal, usa **Consultar ID del canal** con al menos un bot conectado. El panel consulta a WhatsApp y guarda el ID devuelto.
4. Para editar un perfil activo, detén el bot, guarda los cambios e inicia de nuevo con el mismo número. Si la sesión sigue vigente se reutiliza.

El bot usa la foto en el menú e intenta actualizar la foto de perfil de WhatsApp al conectar. WhatsApp puede rechazar ese cambio por restricciones de la cuenta. El panel no necesita una sesión del bot principal. Usa Princess2 como base y ejecuta cada perfil por separado en el mismo servidor.

## Datos

La configuración y la sesión de cada bot viven en `data/<id>/` o en el directorio definido en `DATA_DIR`. Conserva ese volumen entre despliegues y restringe su acceso. El panel no devuelve archivos de sesión a la interfaz. Los comandos de ejecución de código, modificación de archivos del host y exportación de credenciales quedan fuera del entorno gestionado por el panel. El adaptador se comprobó con la revisión de Princess2 indicada arriba.

## Conectar Vercel al servidor

Despliega este repositorio con la integración de GitHub de Vercel. Vercel sirve la carpeta `public`. El dominio de producción `pagina-public.vercel.app` llama a Render por HTTPS y el servidor autoriza ese origen mediante CORS. Las rutas reescritas quedan disponibles para otros despliegues de Vercel.

El origen HTTPS configurado es `https://pagina-dmiv.onrender.com`. Para usar otro servidor, actualiza el origen de la API en `public/app.js` y los destinos en `vercel.json`. Si cambia el dominio de Vercel, actualiza el origen autorizado en `server.mjs` y `public/app.js`. El servidor necesita acceso a WhatsApp y un volumen persistente para `DATA_DIR`. Configura `PANEL_TOKEN` únicamente en ese servidor. Su valor es la clave que introduces al iniciar sesión en el panel.

## Tiempo de conexión y gestión

En el perfil puedes indicar una duración en minutos, horas o días (hasta 365 días). Un campo vacío permite que el bot siga activo hasta detenerlo. El plazo empieza cuando WhatsApp confirma la primera conexión y se conserva al pausar, reconectar o reiniciar el servicio con almacenamiento persistente. Al vencer, se detiene el proceso. Volver a iniciarlo después del vencimiento abre otro período. Si cambias la duración, el nuevo plazo empieza en la siguiente conexión.

En **Mis bots** aparecen primero los conectados. Selecciona un bot para editarlo o eliminarlo. Editar un bot activo requiere detenerlo. Eliminar un bot borra sus datos y su sesión local. Para quitar también el dispositivo de la cuenta de WhatsApp, usa **Dispositivos vinculados** en el teléfono.

## Render

Usa Node.js 22, `npm run build:render` como **Build Command** y `npm start` como **Start Command**. La compilación instala y comprueba Princess2 y Baileys en `.princess2`, que es la ruta predeterminada del servicio en Render. Si ya definiste `PRINCESS_DIR`, debe apuntar a `.princess2`. Configura `PANEL_TOKEN` en **Environment**.

## Accesos para clientes

Entra como administrador con `PANEL_TOKEN`, dejando vacío el campo **Usuario**. En **Usuarios y planes** puedes crear cuentas con contraseña, días de acceso y un límite de bots, renovar sus días, cambiar la contraseña o suspender y reactivar el acceso. Las renovaciones suman días al tiempo restante o, si ya venció, cuentan desde el momento de la renovación. La reactivación de una cuenta suspendida conserva su fecha de vencimiento.

Los clientes entran por la misma página con su usuario y contraseña. Solo pueden gestionar los bots que crearon. Los perfiles que ya existían son del administrador. Cuando vence o se suspende un acceso, sus bots se detienen y los perfiles quedan guardados. Después de renovar o reactivar, el cliente puede iniciar sus bots de nuevo con su sesión guardada. El tiempo de conexión por bot sigue siendo independiente del acceso al panel.

Para vender cuentas, usa un servicio que se mantenga activo y monta un disco persistente para `DATA_DIR`. Ahí se guardan las cuentas, los vencimientos y las sesiones de WhatsApp. En Render Free, los procesos pueden dormirse y los datos locales pueden perderse al reiniciar o desplegar.
