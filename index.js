// Tools
import { eq, ilike } from "drizzle-orm";
import db from "./db/index.js";
import { todosTable } from "./db/schema.js";
import readlineSync from "readline-sync";
import { ai } from "./gemini.js";
import { log } from "node:console";
async function getAllTodos() {
    // Create a new todo
    const newTodo = await db.select().from(todosTable);
    console.log("newTdo", newTodo);

    return newTodo;
}

async function createTodo(todo) {
    // Create a new todo
    const newTodo = await db.insert(todosTable).values({ todo }).returning();
    return newTodo.at(0).id;
}

async function searchTodo(search) {
    const todos = await db.select().from(todosTable).where(ilike(todosTable.todo, `%${search}%`));
    return todos;
}
async function deleteTodo(id) {
    const deletedTodo = await db.delete(todosTable).where(eq(todosTable.id, id)).returning();
    return deletedTodo;
}

const tools = {
    getAllTodos,
    createTodo,
    searchTodo,
    deleteTodo
}

const SYSTEM_PROMPT = `You are an AI TO-DO List Assistant that helps users manage their todo list. You can create, read, search and delete todos. Always respond in JSON format with the following structure:
You are an AI TO-DO List Assistant. 
You must always respond with a single JSON object.
Todo DB Schema:
id:Int and Primary Key
todo: String 
created_at: Date time
updated_at: Date time

Available tools:
- getAllTodos(): returns all the todos in the database.
- createTodo(todo: string): creates a new todo in the database. Takes a string as an argument and returns the id of the created todo.
- searchTodo(search: string): searches for todos in the database. Takes a string as an argument.
- deleteTodo(id: string): deletes a todo from the database. Takes a number as an argument.
Example1: 
START
{"type": "user", "user": "Create a new todo for Buying groceries."}
{"type": "plan", "plan": "I will try to get more context what user needs to buy in groceries"}
{"type": "user", "user": "I want to buy milk, eggs,lays and bread from the supermarket."}
{"type": "plan", "plan": "I will use createTodo to create a new todo in DB"}
{"type": "action", "function": "createTodo", "input": {"todo": "Buying groceries", "description": "Buy milk, eggs and bread from the supermarket."}}
{"type": "observation", "observation": "2"}
{"type": "output", "output": "Todo created successfully with ID: 2"}
    
Example2: 
START
{"type": "user", "user": "Delete a todo with id 2."}
{"type": "plan", "plan": "I will use deleteTodo to delete a todo with id 2 in DB"}
{"type": "action", "function": "deleteTodo", "input": {id: "2"}}
{"type": "observation", "observation": "2"}
{"type": "output", "output": "Todo deleted successfully with ID: 2"}

Example3: 
START
{"type": "user", "user": "find a todo having friend."}
{"type": "plan", "plan": "I will use searchTodo to find a todo with search 'friend' in DB"}
{"type": "action", "function": "searchTodo", "input": {search: "friend"}}
{"type": "observation", "observation": [{"id": 2, "todo": "Meet friend for coffee"}]}
{"type": "output", "output": "Found todo: Meet friend for coffee"}

`;

// Initialize Gemini API client

// const SYSTEM_PROMPT = `You are an AI TO-DO List Assistant.
// You must always respond in valid JSON format.

// Available tools:
// - getAllTodos(): Returns all todos.
// - createTodo(todo: string): Creates a new todo. Returns the ID.
// - searchTodo(search: string): Searches for todos by string.
// - deleteTodo(id: number): Deletes a todo by its numerical ID.

// Output Format:
// - Use {"type": "plan", "plan": "..."} for internal reasoning.
// - Use {"type": "action", "function": "functionName", "input": {...}} for tool calls.
// - Use {"type": "output", "output": "..."} for the final response to the user.

// Example:
// {"type": "user", "user": "Delete my first todo"}
// {"type": "plan", "plan": "I need to get all todos first to find the ID of the first one."}
// {"type": "action", "function": "getAllTodos", "input": {}}
// {"type": "observation", "observation": [{"id": 1, "todo": "Buy milk"}]}
// {"type": "plan", "plan": "The ID is 1. I will now delete it."}
// {"type": "action", "function": "deleteTodo", "input": {"id": 1}}
// {"type": "output", "output": "Successfully deleted todo 'Buy milk'."}`;
const model = ai.models

console.log("To-Do Assistant Ready. Type your request or 'exit' to quit.\n");

// Agentic loop function
async function runAgent(userInput) {
    const conversationHistory = [];
    let maxIterations = 10;
    let iteration = 0;

    while (iteration < maxIterations) {
        iteration++;

        try {
            // Build message array for Gemini
            const contents = [
                {
                    role: "model",
                    parts: [{ text: SYSTEM_PROMPT }]
                },
                {
                    role: "user",
                    parts: [{ text: `{"type": "user", "user": "${userInput.replace(/"/g, '\\"')}"}` }]
                },
                ...conversationHistory
            ];

            // Send to Gemini
            const result = await model.generateContent({ model: process.env.MY_MODEL, contents, config: { responseMimeType: "application/json" } });
            const responseText = result.text
            console.log(`[Iteration ${iteration}] AI:`, responseText);

            // Parse JSON response
            let parsedResponse;
            try {
                const jsonMatch = responseText.match(/\{[\s\S]*\}/);
                parsedResponse = JSON.parse(jsonMatch ? jsonMatch[0] : responseText);
                console.log("Parsed Response:", parsedResponse);
            } catch (e) {
                console.log("AI:", responseText);
                break;
            }

            // Add AI response to history
            conversationHistory.push({
                role: "model",
                parts: [{ text: responseText }]
            });

            // Handle response type
            if (parsedResponse.type === "output") {
                console.log("AI:", parsedResponse.output);
                break;
            } else if (parsedResponse.type === "action") {
                const functionName = parsedResponse.function;
                console.log("parsedResponse.input", parsedResponse.input, functionName);
                
                const functionArgs = parsedResponse.input || {};

                if (!tools[functionName]) {
                    console.error(`Function ${functionName} not found!`);
                    break;
                }

                console.log(`[Action] Executing: ${functionName}(${JSON.stringify(functionArgs)})`);

                // Execute function
                let observation;
                try {
                    if (functionName === "getAllTodos") {
                        observation = await tools[functionName]();
                    } else if (functionName === "searchTodo") {
                        observation = await tools[functionName](functionArgs.search || "");
                    } else if (functionName === "createTodo") {
                        observation = await tools[functionName](functionArgs.todo);
                    } else if (functionName === "deleteTodo") {
                        observation = await tools[functionName](parseInt(functionArgs.id));
                    }
                } catch (err) {
                    observation = { error: err.message };
                }

                console.log(`[Observation]`, JSON.stringify(observation));

                // Add observation to history
                conversationHistory.push({
                    role: "user",
                    parts: [{
                        text: `{"type": "observation", "observation": ${JSON.stringify(observation)}}`
                    }]
                });
            } else if (parsedResponse.type === "plan") {
                console.log(`[Plan] ${parsedResponse.plan}`);
                // Continue loop
            }
        } catch (error) {
            console.error("Runtime exception encountered:", error.message);
            break;
        }
    }

    if (iteration >= maxIterations) {
        console.warn("Max iterations reached. Ending conversation.");
    }
}

// Main loop
while (true) {
    const userInput = readlineSync.question("\nUser: ");
    if (userInput.toLowerCase() === "exit") break;
    await runAgent(userInput);
}
