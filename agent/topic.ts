// One-time: create the Hedera audit topic, then put the printed id in agent/.env
import "dotenv/config";
import { createTopic, hederaClient } from "./hcs.ts";
const client = hederaClient();
console.log(`HCS_TOPIC_ID=${await createTopic(client)}`);
client.close();
