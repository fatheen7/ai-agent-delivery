// This tells our app to load the secret keys from the .env file
require('dotenv').config();

// Import necessary libraries
const express = require('express');
const { VoiceResponse } = require('twilio').twiml;
const fetch = require('node-fetch');

// --- Configuration ---
// Load your secret keys and Twilio number from the .env file
const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID;
const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// Initialize the Express app to create a web server
const app = express();
app.use(express.urlencoded({ extended: true }));

// This is a simple in-memory object to store the conversation history for each call.
// In a production app, you would use a database for this.
const callHistories = {};

// --- Delivery Preferences ---
// In a real application, you would load these preferences from your web dashboard/database.
// For this example, we'll define them here directly.
const deliveryPreferences = {
    fullAddress: "no.5, balaji street, lake view road, kotturpuram, chennai-600085",
    floorBlock: "Block no 14, 3rd Floor",
    houseNumber: "No. 5",
    instructions: "I'll be available after 6pm on weekdays, please give a call before coming. I'll be at home during weekends. If I'm not available, please leave the package in the shoe rack that is directly opposite to the door, it has a Nike box on top of it."
};

/**
 * Main function to get a response from the Gemini API.
 * This is similar to the function in the frontend code.
 */
async function getConversationalResponse(history) {
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-05-20:generateContent?key=${GEMINI_API_KEY}`;
    
    const now = new Date();
    const currentTime = now.toLocaleString('en-US', { weekday: 'long', hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' });

    const systemInstruction = `You are an AI assistant for a customer. You are on a phone call with a delivery driver in Chennai, India. Your responses must be short, crisp, and in English.

    Current context: It is currently ${currentTime}.

    Delivery Information:
    - Address: "${deliveryPreferences.fullAddress}"
    - Floor/Block: "${deliveryPreferences.floorBlock}"
    - House No: "${deliveryPreferences.houseNumber}"
    - Instructions: "${deliveryPreferences.instructions}"

    Your tasks:
    1. Guide the driver. If they are nearby, provide specific details like block or floor number.
    2. Handle a "lost" driver: If the driver says they are lost, respond with: "I'm sending you a Google Maps link to the location via SMS." Then, state the full address.
    3. Follow time-based instructions: If the customer is available now, instruct the driver to proceed to the door for a handoff. Do NOT tell the driver to call the customer. If unavailable, provide the safe-drop location.
    4. Confirm and end: Once the task is complete, thank the driver.
    5. Be concise. Only respond with the words you would speak.`;

    const payload = {
        contents: history,
        systemInstruction: { parts: [{ text: systemInstruction }] }
    };

    try {
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!response.ok) {
            throw new Error(`API request failed with status ${response.status}`);
        }
        const result = await response.json();
        return result.candidates[0].content.parts[0].text.trim();
    } catch (error) {
        console.error("Error calling Gemini API:", error);
        return "I'm sorry, I'm having trouble connecting. Please try again later.";
    }
}

/**
 * This is the main endpoint that Twilio will call.
 * It handles the entire conversation flow.
 */
app.post('/voice', async (req, res) => {
    const twiml = new VoiceResponse();
    const callSid = req.body.CallSid; // Unique ID for each call

    // Initialize history for a new call
    if (!callHistories[callSid]) {
        callHistories[callSid] = [];
    }

    const history = callHistories[callSid];
    const driverInput = req.body.SpeechResult;

    // If the driver said something, add it to the history
    if (driverInput) {
        history.push({ role: 'user', parts: [{ text: driverInput }] });
    }

    // Get the AI's next response
    const aiResponseText = await getConversationalResponse(history);
    history.push({ role: 'model', parts: [{ text: aiResponseText }] });

    // Tell Twilio to speak the AI's response and then listen for the driver's reply
    const gather = twiml.gather({
        input: 'speech',
        action: '/voice', // Send the result back to this same endpoint
        speechTimeout: 'auto',
        speechModel: 'phone_call'
    });
    gather.say({ voice: 'Google.en-IN-Standard-A' }, aiResponseText);

    // If the driver says nothing, Twilio will come back here. We'll just repeat the last instruction.
    twiml.redirect({ method: 'POST' }, '/voice');

    res.type('text/xml');
    res.send(twiml.toString());
});

// --- Start the Server ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
