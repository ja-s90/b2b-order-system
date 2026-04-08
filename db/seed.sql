-- Customers
INSERT INTO customers (name, email, phone) 
VALUES ('ACME Corp', 'ops@acme.com', '555-0199');

INSERT INTO customers (name, email, phone) 
VALUES ('Stark Industries', 'tony@stark.com', '555-0200');

-- Insert fake products
-- Product 1 is $12.99 (1299 cents)
INSERT INTO products (sku, name, price_cents, stock) 
VALUES ('abc-123', 'Industrial Widget', 1299, 100);

-- Product 2 is $45.00 (4500 cents)
INSERT INTO products (sku, name, price_cents, stock) 
VALUES ('xyz-987', 'Titanium Bolt', 4500, 50);