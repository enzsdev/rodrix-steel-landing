# Publicar el catálogo de Rodrix Steel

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
