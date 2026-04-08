require('dotenv').config();
const express = require('express');
const { z } = require('zod'); // Imports validation tool
const db = require('./db');   // Imports DB connection 

const swaggerui = require('swagger-ui-express');
const YAML = require('yamljs');
const swawggerDocument = YAML.load('./openapi.yaml');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(express.json());
app.use('/api-docs', swaggerui.serve, swaggerui.setup(swawggerDocument));


// Customer Validations
const customerSchema = z.object({
    name: z.string().min(1, "Name is required"),
    email: z.string().email("Invalid email format"),
    phone: z.string().optional()
});

// Health Check 
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', message: 'Customers API is running smoothly!' });
});


// --- METHODS ---

// Customer Create (POST)
app.post('/customers', async (req, res) => {
    try {
        // Validate the incoming data
        const validatedData = customerSchema.parse(req.body);

        // Insert valid data into DB
        const [result] = await db.query(
            'INSERT INTO customers (name, email, phone) VALUES (?, ?, ?)',
            [validatedData.name, validatedData.email, validatedData.phone]
        );

        // Confirmation Response
        res.status(201).json({
            message: 'Customer created successfully',
            customerId: result.insertId
        });

    } catch (error) {
        // If the name or email are not valid
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: error.errors });
        }
        // If the email is already registered
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'A customer with this email already exists.' });
        }
        
        // Global Error Handler
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// GET CUSTOMERS BY ID
app.get('/customers/:id', async (req, res) => {
    try {
        const customerId = req.params.id;
        const [rows] = await db.query('SELECT * FROM customers WHERE id = ?', [customerId]);

        if (rows.length === 0) {
            return res.status(404).json({ error: 'Customer Not Found' });
        }

        res.status(200).json(rows[0]);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// GET CUSTOMERS LIST WITH SEARCH and pagination
app.get('/customers', async (req, res) => {
    try {
        const { search, cursor, limit = 10 } = req.query;
        let query = 'SELECT * FROM customers WHERE 1=1';
        let params = [];

        if (search) {
            query += ' AND name LIKE ?';
            params.push(`%${search}%`);
        }
        if (cursor) {
            query += ' AND id > ?';
            params.push(cursor);
        }

        query += ' ORDER BY id ASC LIMIT ?';
        params.push(Number(limit));

        const [rows] = await db.query(query, params);
        
        // Grab the ID of the last item to use as the next cursor
        const nextCursor = rows.length > 0 ? rows[rows.length - 1].id : null;

        res.status(200).json({ data: rows, next_cursor: nextCursor });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// UPDATE A CUSTOMER (PUT)
app.put('/customers/:id', async (req, res) => {
    try {
        // Let's use your Zod schema here too so they can't update with a bad email!
        const validatedData = customerSchema.parse(req.body);

        const [result] = await db.query(
            'UPDATE customers SET name = ?, email = ?, phone = ? WHERE id = ?', 
            [validatedData.name, validatedData.email, validatedData.phone, req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Customer Not Found' });
        }
        res.status(200).json({ message: 'Customer Updated Successfully' });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return res.status(400).json({ error: error.errors });
        }
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// DELETE A CUSTOMER
app.delete('/customers/:id', async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM customers WHERE id = ?', [req.params.id]);

        // FIXED: Added 'result.' before affectedRows
        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Customer Not Found' });
        }
        res.status(200).json({ message: 'Customer Deleted Successfully' });
    } catch (error) {
        console.error(error);
        res.status(400).json({ error: 'Cannot delete customer. They likely have existing orders.', details: error.message });
    }
});

// Routing for Orders API (Internal Verifier)
app.get('/internal/customers/:id', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        const expectedToken = `Bearer ${process.env.SERVICE_TOKEN}`;

        if (authHeader !== expectedToken) {
            return res.status(401).json({ error: 'Unauthorized. Invalid Service Token' });
        }
        const [rows] = await db.query('SELECT * FROM customers WHERE id = ?', [req.params.id]);

        if (rows.length === 0) {
            return res.status(404).json({ error: 'Customer Not Found' });
        }
        res.status(200).json(rows[0]);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// Start the server 
app.listen(PORT, () => {
    console.log(`Customers API is listening on port ${PORT}`);
});