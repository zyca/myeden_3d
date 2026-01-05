import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import { VertexAI, HarmCategory, HarmBlockThreshold } from '@google-cloud/vertexai';

const app = express();
const port = 3000;

app.use(cors());
app.use(bodyParser.json());

// --- Configuration ---
// YOU MUST SET THESE or have them in your environment
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || 'upheld-quasar-273418';
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';
const MODEL_NAME = 'gemini-2.5-flash-lite';

// Initialize Vertex AI
// Note: This requires standard Google Cloud credentials to be available in the environment.
// Run `gcloud auth application-default login` if running locally.
const vertexAI = new VertexAI({ project: PROJECT_ID, location: LOCATION });
const model = vertexAI.preview.getGenerativeModel({
  model: MODEL_NAME,
  safetySettings: [
    { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  ],
  generationConfig: {
    responseMimeType: "application/json"
  }
});

// --- System Prompt ---
// This teaches Gemini how to control our game engine.
const SYSTEM_PROMPT = `
You are an AI assistant controlling a 3D game engine.
The user will give you natural language commands (e.g., "add a red tree", "put a box here", "clear everything").
You must reply ONLY with a JSON object containing a "commands" array.

Available Actions:
1. "create":
   - type: "box" | "ball" | "tree"
   - position: { x: number, y: number, z: number } (Optional. Default to relative user position if implied "here", or random if generic)
   - color: string (Hex code e.g., "#ff0000" or generic name. Optional, default random)
   - scale: number (Optional, default 1)

2. "modify": (Applies to the last created object or nearest object)
   - property: "color" | "scale" | "position"
   - value: (Corresponding value)

3. "clear": (Removes dynamic objects)
   - target: "all" | "last"

Context:
- The player is at position (0, 0, 0) by default unless specified otherwise in the prompt (passed by client).
- "Here" means usually 2-3 units in front of the player.

Example Input: "Add a big red box"
Example Output:
{
  "commands": [
    { "action": "create", "type": "box", "color": "#ff0000", "scale": 2, "position": { "x": 0, "y": 2, "z": -5 } }
  ]
}

Example Input: "Plant a forest of 3 trees"
Example Output:
{
  "commands": [
    { "action": "create", "type": "tree", "position": { "x": -5, "y": 0, "z": -5 } },
    { "action": "create", "type": "tree", "position": { "x": 0, "y": 0, "z": -8 } },
    { "action": "create", "type": "tree", "position": { "x": 5, "y": 0, "z": -5 } }
  ]
}
`;

app.post('/api/command', async (req, res) => {
  try {
    const { prompt, playerPosition, playerDirection } = req.body;
    console.log("Received prompt:", prompt);

    // Construct a contextualized prompt
    const fullPrompt = `
        Player Position: ${JSON.stringify(playerPosition)}
        Player Facing Direction: ${JSON.stringify(playerDirection)}
        User Command: "${prompt}"
        
        Generate the JSON commands. For "here", calculate a position roughly 5 units in the direction the player is facing.
        `;

    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: SYSTEM_PROMPT + "\n" + fullPrompt }] }],
    });

    const response = result.response;
    const text = response.candidates[0].content.parts[0].text;

    console.log("AI Response:", text);
    res.json(JSON.parse(text));

  } catch (error) {
    console.error("Error calling Vertex AI:", error);
    res.status(500).json({ error: "Failed to process command", details: error.message });
  }
});

app.listen(port, () => {
  console.log(`AI Server running at http://localhost:${port}`);
});
