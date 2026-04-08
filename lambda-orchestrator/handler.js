const serverless= require('serverless-http');
const express = require('express');
const axios = require('axios');
const { create } = require('node:domain');
require('dotenv').config();

const app = express();
app.use(express.json());

//
app.post('/orchestrator/create-and-confirm-order', async(req,res)=>{
    const{customer_id, items, idempotency_key, correlation_id}=req.body;

    //check that the info was sent properly
    if(!customer_id || !items || !idempotency_key){
        return res.status(400).json({error: 'Missing required fields: customer_id, items or idempotency key'});
    }

    try{
        //Validate the Customer
        let customerData;
        try{
            const customerResponse = await axios.get(`${process.env.CUSTOMERS_API_URL}/internal/customers/${customer_id}`,
                {headers: {Authorization: `Bearer ${process.env.SERVICE_TOKEN}`}
            });

            customerData = customerResponse.data;
        } catch (error){
            return res.status(400).json({error: 'Orchestrator Failed: Customer not found'});
        }

        // Create Order
        let orderData;
        try{
            const createResponse= await axios.post(`${process.env.ORDERS_API_URL}/orders`,
                {customer_id,items},
                {headers: { Authorization: `Bearer ${process.env.SERVICE_TOKEN}`}
            }
            );
            orderData = createResponse.data;
        } catch (error){
            return res.status(400).json({
                error: 'Orchestrator failed to create order',
                details: error.response?.data?.error||error.message
            });
        }

        //Confirm the order with idempotency key
        let confirmData;
        try{
            const confirmResponse = await axios.post(`${process.env.ORDERS_API_URL}/orders/${orderData.order_id}/confirm`,{},{
                headers: {
                    Authorization: `Bearer ${process.env.SERVICE_TOKEN}`,
                    'X-Idempotency-Key':idempotency_key}
            });
            confirmData=confirmResponse.data;
        } catch (error){
            return res.status(400).json({
                error: 'Orchestrator failed to confirm order',
                details: error.response?.data?.error || error.message
            });
        }

        // Return the Order Receipt
        res.status(201).json({
            success:true,
            correlationId: correlation_id || 'N/A',
            data:{
                customer: customerData,
                order: confirmData
            }
        });
    } catch (error) {
        console.error('Critical Orchestrator Error:', error.message);
        res.status(500).json({error: 'Internal Orchestrator Error'});
    }
});

module.exports.api=serverless(app);