# Sistema de Pedidos B2B (B2B Order System)

Un sistema de gestion de pedidos B2B basado en microservicios. Este proyecto utiliza Node.js, Express, MySQL, Docker y el framework Serverless para orquestar transacciones complejas entre servicios.

## Caracteristicas Principales
* Transacciones y Rollbacks: Bloqueo estricto de base de datos (FOR UPDATE) para evitar sobreventa de inventario.
* Idempotencia: Implementacion de X-Idempotency-Key para confirmaciones de pedidos seguras.
* Seguridad y Validacion: Autenticacion hibrida (JWT para operadores, Service Token para microservicios) y validacion estricta de esquemas con Zod.
* Paginacion: Endpoints optimizados con paginacion basada en cursor (cursor y limit).
* Reglas de Negocio: Cancelacion de pedidos validada (pedidos CONFIRMED solo pueden cancelarse dentro de los primeros 10 minutos).

## Arquitectura
* API de Clientes (Puerto 3001): Gestiona clientes y proporciona validacion interna.
* API de Pedidos (Puerto 3002): Gestiona inventario y pedidos.
* Base de Datos (Puerto 3306): MySQL 8 en contenedor con inicializacion automatica (schema.sql y seed.sql).
* Orquestador (Puerto 3000): AWS Lambda que coordina la creacion y confirmacion en una sola llamada.

## Estructura del Repositorio
* /customers-api - Codigo fuente de Clientes (incluye openapi.yaml con documentacion Swagger).
* /orders-api - Codigo fuente de Pedidos (incluye openapi.yaml con documentacion Swagger).
* /lambda-orchestrator - Proyecto Serverless Framework.
* /db - Scripts SQL de despliegue inicial.
* docker-compose.yml - Orquestacion local.

---

## Configuracion del Entorno

1. Clona este repositorio.
2. Copia los archivos .env.example proporcionados en cada directorio y renombralos a .env.

1. customers-api/.env
    PORT=3001
    DB_HOST=b2b_mysql
    DB_USER=b2b_user
    DB_PASSWORD=b2b_password
    DB_NAME=b2b_orders
    SERVICE_TOKEN=my_super_secret_internal_token

2. orders-api/.env
    PORT=3002
    DB_HOST=b2b_mysql
    DB_USER=b2b_user
    DB_PASSWORD=b2b_password
    DB_NAME=b2b_orders
    CUSTOMERS_API_URL=http://customers-api:3001
    SERVICE_TOKEN=my_super_secret_internal_token
    JWT_SECRET=mi_super_secreto_para_jwt_123

3. lambda-orchestrator/.env
    CUSTOMERS_API_URL=http://localhost:3001
    ORDERS_API_URL=http://localhost:3002
    SERVICE_TOKEN=my_super_secret_internal_token

---

## Levantamiento Local

### 1. Iniciar las APIs y la Base de Datos
Con Docker Desktop en ejecucion, levanta la infraestructura desde la raiz del proyecto:

    docker-compose build
    docker-compose up -d

(Nota: MySQL tardara ~20 segundos en ejecutar los scripts de siembra la primera vez).

### 2. Iniciar el Orquestador (Lambda)
En una nueva terminal, inicia la simulacion de Serverless offline:

    cd lambda-orchestrator
    npm install
    npm run dev

---

## Documentacion Interactiva (Swagger UI)

Una vez que los contenedores de Docker esten en ejecucion, puedes interactuar con las APIs y probar los endpoints directamente desde tu navegador:

* Documentacion API de Clientes: http://localhost:3001/api-docs
* Documentacion API de Pedidos: http://localhost:3002/api-docs

---

## Ejemplos de Uso (cURL)

### 1. Verificar Salud (Health Checks)

    curl -X GET http://localhost:3001/health
    curl -X GET http://localhost:3002/health

### 2. Obtener Token JWT (Operadores Backoffice)
La API de Pedidos requiere un token JWT para operaciones manuales. Genera uno asi:

    curl -X POST http://localhost:3002/login

(Copia el "token" devuelto para usarlo en el header Authorization: Bearer <token> de las siguientes peticiones).

### 3. Paginacion y Busqueda (Requiere JWT)

    curl -X GET "http://localhost:3002/orders?status=CREATED&limit=5" \
      -H "Authorization: Bearer <TU_TOKEN_JWT>"

### 4. Orquestar un Pedido Completo (Lambda)
El Orquestador se encarga de usar el Service Token internamente para crear y confirmar la transaccion:

    curl -X POST http://localhost:3000/orchestrator/create-and-confirm-order \
      -H "Content-Type: application/json" \
      -d '{
        "customer_id": 1,
        "items": [
          { "product_id": 1, "qty": 1 }
        ],
        "idempotency_key": "orchestrator-test-001",
        "correlation_id": "req-999"
      }'

---

## Despliegue en AWS Lambda

Para desplegar el Orquestador en un entorno real de AWS:

    cd lambda-orchestrator
    npx serverless deploy

(Asegurate de configurar CUSTOMERS_API_URL y ORDERS_API_URL con las URLs publicas de tus servicios antes de desplegar).

Invocacion en AWS:

    curl -X POST https://<TU_API_GATEWAY_URL>/orchestrator/create-and-confirm-order \
      -H "Content-Type: application/json" \
      -d '{ ... }'

---

## Apagado y Limpieza
Para detener los contenedores y liberar los puertos:

    docker-compose down