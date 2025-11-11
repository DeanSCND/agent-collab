#!/usr/bin/env node

const args = process.argv.slice(2);

function parseArgs(rawArgs) {
  const result = {};
  let i = 0;
  while (i < rawArgs.length) {
    const token = rawArgs[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = rawArgs[i + 1];
      if (!next || next.startsWith('--')) {
        result[key] = true;
        i += 1;
      } else {
        if (result[key] !== undefined) {
          if (!Array.isArray(result[key])) {
            result[key] = [result[key]];
          }
          result[key].push(next);
        } else {
          result[key] = next;
        }
        i += 2;
      }
    } else {
      if (!result._) result._ = [];
      result._.push(token);
      i += 1;
    }
  }
  return result;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) return '';
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
  const options = parseArgs(args);
  const ticketId = options.ticket || options.id;
  if (!ticketId) {
    console.error('Usage: bridge-reply --ticket <id> [--message "..."] [--agent Jerry]');
    process.exit(1);
  }

  let payload = options.message;
  if (!payload) {
    payload = await readStdin();
  }
  if (!payload) {
    console.error('No reply payload provided (use --message or pipe stdin).');
    process.exit(1);
  }

  const brokerUrl = options['broker-url'] || process.env.BRIDGE_BROKER_URL || 'http://127.0.0.1:5050';
  const metadata = {};
  if (options.agent) metadata.agent = options.agent;
  if (options.status) metadata.status = options.status;

  const body = {
    ticketId,
    payload,
    metadata,
  };

  try {
    const response = await fetch(new URL('/replies', brokerUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`Reply failed (${response.status}): ${text}`);
      process.exit(1);
    }

    console.log(`Reply posted for ticket ${ticketId}`);
  } catch (error) {
    console.error(`Failed to contact broker: ${error.message}`);
    process.exit(1);
  }
}

main();
