require('dotenv').config();
const express = require('express');
const { z } = require('zod');
const jwt = require('jsonwebtoken'); 
const axios = require('axios');
const db = require('./db');

const swaggerui = require('swagger-ui-express');
const YAML = require('yamljs');
const swaggerDocument = YAML.load('./openapi.yaml');    

const app = express();
const PORT = process.env.PORT || 3002;

app.use(express.json());
app.use('/api-docs', swaggerui.serve, swaggerui.setup(swaggerDocument));

// Zod Schemas for Validation
const productSchema = z.object({
    sku: z.string().min(1, "SKU is required"),
    name: z.string().min(1, "Name is required"),
    price_cents: z.number().int().nonnegative("Price must be a positive integer"),
    stock: z.number().int().nonnegative("Stock cannot be negative")
});

const productUpdateSchema = z.object({
    price_cents: z.number().int().nonnegative().optional(),
    stock: z.number().int().nonnegative().optional()
}).refine(data => data.price_cents !== undefined || data.stock !== undefined, {
    message: "Must provide either price_cents or stock to update"
});

const orderSchema = z.object({
    customer_id: z.number().int().positive("Invalid Customer ID"),
    items: z.array(z.object({
        product_id: z.number().int().positive(),
        qty: z.number().int().positive()
    })).min(1, "Order must have at least one item")
});

// Public Health Check Endpoint
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', message: 'Orders API is Up and Running' });
});

// Mock Login for Operators to get a JWT
app.post('/login', (req, res) => {
    const token = jwt.sign(
        { role: 'operator' }, 
        process.env.JWT_SECRET || 'default_secret', 
        { expiresIn: '2h' }
    );
    res.json({ message: 'Login successful', token: token });
});


// AUTH Path: Middleware to authenticate both internal service calls and backoffice operators.
const authenticate = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ error: 'Unauthorized. Missing token.' });

    const token = authHeader.split(' ')[1];

    //  Allow Internal Service Token (For Orchestrator / internal calls)
    if (token === process.env.SERVICE_TOKEN) {
        return next();
    }

    // 2. Allow valid JWT (For Backoffice Operators)
    jwt.verify(token, process.env.JWT_SECRET || 'default_secret', (err, user) => {
        if (err) return res.status(403).json({ error: 'Forbidden. Invalid or expired JWT.' });
        req.user = user; // Attach decoded user data to request
        next();
    });
};

// Apply auth middleware to all subsequent routes
app.use(authenticate);


// --- PRODUCT API METHODS ---

app.post('/products', async (req, res) => {
    try {
        const validatedData = productSchema.parse(req.body); // Zod Validation
        const [result] = await db.query(
            'INSERT INTO products (sku, name, price_cents, stock) VALUES (?,?,?,?)',
            [validatedData.sku, validatedData.name, validatedData.price_cents, validatedData.stock]
        );
        res.status(201).json({ message: 'Product Created', productId: result.insertId });
    } catch (error) {
        if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'SKU already exists.' });
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.get('/products/:id', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM products WHERE id = ?', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Product not found' });
        res.status(200).json(rows[0]);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.get('/products', async (req, res) => {
    try {
        const { search, cursor, limit = 10 } = req.query;
        let query = 'SELECT * FROM products WHERE 1=1';
        let queryParams = [];

        if (search) {
            query += ' AND name LIKE ?';
            queryParams.push(`%${search}%`);
        }
        if (cursor) {
            query += ' AND id > ?';
            queryParams.push(cursor);
        }

        query += ' ORDER BY id ASC LIMIT ?';
        queryParams.push(Number(limit));

        const [rows] = await db.query(query, queryParams);
        const nextCursor = rows.length > 0 ? rows[rows.length - 1].id : null;
        
        res.status(200).json({ data: rows, next_cursor: nextCursor });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.patch('/products/:id', async (req, res) => {
    try {
        const validatedData = productUpdateSchema.parse(req.body); // Zod Validation
        let updates = [];
        let params = [];

        if (validatedData.price_cents !== undefined) { updates.push('price_cents = ?'); params.push(validatedData.price_cents); }
        if (validatedData.stock !== undefined) { updates.push('stock=?'); params.push(validatedData.stock); }
        
        const [result] = await db.query(`UPDATE products SET ${updates.join(', ')} WHERE id=?`, [...params, req.params.id]);
        if (result.affectedRows === 0) return res.status(404).json({ error: 'Product not found' });
        res.status(200).json({ message: 'Product updated successfully' });
    } catch (error) {
        if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});


// --- ORDER API METHODS ---

app.get('/orders/:id', async (req, res) => {
    try {
        const [orders] = await db.query('SELECT * FROM orders WHERE id = ?', [req.params.id]);
        if (orders.length === 0) return res.status(404).json({ error: 'Order not found' });

        const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [req.params.id]);
        
        const finalOrder = {
            ...orders[0],
            items: items
        };
        res.status(200).json(finalOrder);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.get('/orders', async (req, res) => {
    try {
        const { status, from, to, cursor, limit = 10 } = req.query;
        let query = 'SELECT * FROM orders WHERE 1=1';
        let params = [];

        if (status) { query += ' AND status = ?'; params.push(status); }
        if (from) { query += ' AND created_at >= ?'; params.push(`${from} 00:00:00`); }
        if (to) { query += ' AND created_at <= ?'; params.push(`${to} 23:59:59`); }
        if (cursor) { query += ' AND id > ?'; params.push(cursor); }

        query += ' ORDER BY id ASC LIMIT ?';
        params.push(Number(limit));

        const [rows] = await db.query(query, params);
        const nextCursor = rows.length > 0 ? rows[rows.length - 1].id : null;
        
        res.status(200).json({ data: rows, next_cursor: nextCursor });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

app.post('/orders', async (req, res) => {
    let validatedData;
    try {
        validatedData = orderSchema.parse(req.body); // Zod Validation
    } catch (validationError) {
        return res.status(400).json({ error: validationError.errors });
    }

    const { customer_id, items } = validatedData;
    const connection = await db.getConnection();

    try {
        try {
            await axios.get(`${process.env.CUSTOMERS_API_URL}/internal/customers/${customer_id}`, 
                { headers: { Authorization: `Bearer ${process.env.SERVICE_TOKEN}` } }
            );
        } catch (apiError) {
            return res.status(404).json({ error: 'Customer not found in Customers API' });
        }

        await connection.beginTransaction(); 

        let total_cents = 0;

        for (const item of items) {
            const [products] = await connection.query('SELECT * FROM products WHERE id=? FOR UPDATE', [item.product_id]);

            if (products.length === 0) throw new Error(`Product ID ${item.product_id} not found`);

            const product = products[0];
            if (product.stock < item.qty) throw new Error(`Insufficient stock for ${product.name}. Only ${product.stock} left.`);

            await connection.query('UPDATE products SET stock = stock - ? WHERE id = ?', [item.qty, product.id]); 

            const subtotal = product.price_cents * item.qty;  
            total_cents += subtotal;

            item.unit_price_cents = product.price_cents;  
            item.subtotal_cents = subtotal; 
        }

        const [orderResult] = await connection.query( 
            'INSERT INTO orders (customer_id, status, total_cents) VALUES(?,?,?)',
            [customer_id, 'CREATED', total_cents]
        );
        const orderId = orderResult.insertId;

        for (const item of items) {
            await connection.query(
                'INSERT INTO order_items (order_id, product_id, qty, unit_price_cents, subtotal_cents) VALUES (?,?,?,?,?)',
                [orderId, item.product_id, item.qty, item.unit_price_cents, item.subtotal_cents]
            );
        }

        await connection.commit();

        res.status(201).json({
            message: 'Order created successfully',
            order_id: orderId,
            status: 'CREATED',
            total_cents: total_cents
        });
    } catch (error) {
        await connection.rollback(); 
        console.error("Order failed:", error.message);
        const isClientError = error.message.includes('stock') || error.message.includes('not found');
        res.status(isClientError ? 400 : 500).json({ error: error.message }); 
    } finally {
        connection.release(); 
    }
});

app.post('/orders/:id/confirm', async (req, res) => {
    const idempotencyKey = req.headers['x-idempotency-key']; 
    const orderId = req.params.id;
    const expiresAt = new Date(Date.now() + 24*60*60*1000);

    if (!idempotencyKey) {
        return res.status(400).json({ error: 'The X-Idempotency-Key header is required!' });
    }

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();

        const [existingKeys] = await connection.query(
            'SELECT * FROM idempotency_keys WHERE idempotency_key=?', [idempotencyKey]
        );

        if (existingKeys.length > 0) {
            await connection.rollback();
            return res.status(200).json(existingKeys[0].response_body);
        }

        const [orderCheck] = await connection.query(
            'SELECT * FROM orders WHERE id=? FOR UPDATE', [orderId]
        );

        if (orderCheck.length === 0) throw new Error('Order Not Found');
        if (orderCheck[0].status !== 'CREATED') {
            throw new Error(`Order cannot be confirmed because it is currently ${orderCheck[0].status}`);
        }

        await connection.query('UPDATE orders SET status = "CONFIRMED" WHERE id=?', [orderId]);

        const responsePayload = {
            message: 'Order confirmed successfully',
            order_id: orderId,
            status: 'CONFIRMED'
        };

        await connection.query(
            'INSERT INTO idempotency_keys (idempotency_key, target_type, target_id, status, response_body, expires_at) VALUES (?,?,?,?,?,?)',
            [idempotencyKey, 'ORDER_CONFIRM', orderId, 'SUCCESS', JSON.stringify(responsePayload), expiresAt]
        );

        await connection.commit(); 
        res.status(200).json(responsePayload);
    } catch (error) {
        await connection.rollback(); 
        console.error(error);
        res.status(400).json({ error: error.message });
    } finally {
        connection.release();
    }
});

app.post('/orders/:id/cancel', async (req, res) => {
    const orderId = req.params.id;
    const { reason } = req.body; 
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [orders] = await connection.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
        
        if (orders.length === 0) throw new Error('Order not found');

        const order = orders[0];

        if (order.status === 'CANCELED') throw new Error('This order has already been canceled.');

        if (order.status === 'CONFIRMED') {
            const orderTime = new Date(order.created_at).getTime();
            const currentTime = Date.now();
            const minutesPassed = (currentTime - orderTime) / (1000 * 60);

            if (minutesPassed > 10) {
                throw new Error('CONFIRMED orders can only be canceled within 10 minutes of creation.');
            }
        }

        const [items] = await connection.query('SELECT * FROM order_items WHERE order_id = ?', [orderId]);

        for (const item of items) {
            await connection.query(
                'UPDATE products SET stock = stock + ? WHERE id = ?',
                [item.qty, item.product_id]
            );
        }

        await connection.query('UPDATE orders SET status = "CANCELED" WHERE id = ?', [orderId]);

        await connection.commit();

        res.status(200).json({
            message: 'Order canceled and stock restored successfully',
            order_id: orderId,
            status: 'CANCELED',
            reason: reason || 'No reason provided'
        });

    } catch (error) {
        await connection.rollback(); 
        console.error("Cancellation failed:", error.message);
        res.status(400).json({ error: error.message });
    } finally {
        connection.release();
    }
});

app.listen(PORT, () => {
    console.log(`Orders API is listening on port ${PORT}`);
});