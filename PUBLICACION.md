# Publicar el catálogo de Rodrix Steel

## Vercel

El proyecto `enzsdevs-projects/rodrix-steel-landing` publica la rama `master`. La configuración `vercel.json` sirve los archivos estáticos de `dist` y dirige catálogo, sesiones, archivos y fichas públicas a `api/index.mjs`.

El backend usa la base Turso `rodrix-catalogo`, plan Starter gratuito, en `iad1`. Vercel proporciona `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` como variables privadas del servidor. Las cuentas, sesiones y archivos del catálogo se conservan en esa base. Las cargas de archivos se envían en fragmentos y las descargas grandes se transmiten como respuesta continua.

La migración inicial se ejecuta con `node --env-file=.env.local server/migrate-to-cloud.mjs`, después de vincular el proyecto y recuperar sus variables de desarrollo. Se conservan los hashes de las contraseñas y los identificadores de productos. El marcador de migración impide que una segunda ejecución sobrescriba cambios posteriores.

Para revisar una publicación con las variables de producción antes de asociarla al dominio, usa `vercel deploy --prod --skip-domain`, verifica catálogo y panel y después ejecuta `vercel promote` con la URL verificada.

Los datos de la vista local y de Turso evolucionan de forma independiente después de la migración. La copia creada por `npm run backup` corresponde a la base SQLite local. Para la base publicada utiliza las funciones de copia y restauración de Turso.

## Servidor local

La web, el panel y la API se sirven desde un único proceso Node con SQLite. Las fotografías y fichas subidas, los productos y las cuentas se guardan en `catalog.sqlite`. El directorio `dist` por sí solo contiene únicamente la interfaz.

## Vista local

Con Node 24.16 o posterior, ejecuta `npm ci` la primera vez y abre `Abrir vista previa.cmd`. La web se encuentra en `http://127.0.0.1:4180/` y el panel en `/admin/`. Para editar con recarga automática, `npm run dev` sirve también la API en el puerto 3000.

## Servidor con disco persistente

1. Usa un servicio Node con una instancia y un volumen privado que persista entre despliegues. Construye la aplicación con `npm ci --include=dev` y `npm run build`. Incluye `dist`, `server` y `package.json` en el servidor.
2. Configura `NODE_ENV=production`, `RODRIX_DATA_DIR` con la ruta absoluta del volumen y `RODRIX_ORIGIN` con la dirección HTTPS pública. El proceso admite `PORT` o `RODRIX_PORT`. Escucha en `127.0.0.1` por defecto. En un contenedor con entrada de red privada, configura `RODRIX_HOST=0.0.0.0`.
3. Inicia el proceso con `npm start`. Configura el proxy HTTPS para conservar la cabecera `Host` con el dominio público y restringe el acceso directo al proceso. Si el proxy recibe el dominio sin `www`, redirígelo al dominio oficial o consérvalo en `Host` para que la aplicación lo redirija.
4. En un catálogo nuevo, crea la primera cuenta desde una terminal del servidor con `node server/provision-user.mjs NombreDeUsuario`. Usa el mismo `RODRIX_DATA_DIR` que el servicio. El comando pide la contraseña sin mostrarla. En una migración, restaura la copia existente para conservar cuentas y contenido.
5. Comprueba `/`, `/admin/`, `/api/catalog`, una ficha de producto y `/sitemap.xml` antes de dirigir el tráfico al servicio. La indexación se habilita únicamente en `https://www.rodrix-steel.com` en modo producción. El panel y las vistas de prueba llevan `noindex`. Las promociones usan la fecha de Perú.

## Copias y restauración

Ejecuta `npm run backup -- /ruta/privada/de/copias` con la misma configuración de datos. El comando crea una instantánea consistente aunque el servicio esté activo y comprueba su integridad. Conserva copias con acceso restringido en almacenamiento independiente del servidor.

Para ensayar una restauración, copia la instantánea con el nombre `catalog.sqlite` a un directorio vacío y arranca una instancia local con `RODRIX_DATA_DIR` apuntando allí y otro `RODRIX_PORT`. Verifica el acceso, los productos y sus archivos. Para recuperar el servicio real, detenlo y cambia el directorio de datos a una restauración verificada.
