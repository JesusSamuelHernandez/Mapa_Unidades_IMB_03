Guía de Configuración: Token de Mapbox
Para que el Mapa_redes.html funcione correctamente, cada usuario debe configurar su propio Access Token. Esto garantiza la autonomía del proyecto y el control de cuotas de visualización.

Paso 1: Crear una cuenta en Mapbox
Ve a Mapbox.com y regístrate para obtener una cuenta gratuita.

Una vez que hayas verificado tu correo, inicia sesión y ve a tu Account Dashboard.

Paso 2: Generar el Access Token
En el dashboard, busca la sección "Access tokens".

Haz clic en el botón "+ Create a token".

Ponle un nombre descriptivo (ej. Mapa_Salud_Institucional).

IMPORTANTE (Seguridad): En la sección de "Public scopes", asegúrate de que solo estén marcados los permisos básicos:

styles:read

fonts:read

datasets:read (opcional)

En "URL restrictions", si vas a desplegar el mapa en un servidor específico, añade la dirección (URL) del sitio para que nadie más pueda usar tu token fuera de esa web.

Haz clic en "Create token" y copia el código que empieza con pk.ey....

Paso 3: Implementación en el Código
Para activar el mapa con tu nuevo token, sigue estos pasos:

Abre el archivo config_example.js reemplaza tu token donde lo indica y cambia el nombre del archivo por config.js.

Guarda el archivo y recarga el mapa en tu navegador.