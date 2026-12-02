// A simple joke API server
const http = require('http');
const url = require('url');

// Sample jokes database
const jokes = [
  {
    id: 1,
    question: "Why don't scientists trust atoms?",
    answer: "Because they make up everything!"
  },
  {
    id: 2,
    question: "What do you call fake spaghetti?",
    answer: "An impasta!"
  },
  {
    id: 3,
    question: "Why did the scarecrow win an award?",
    answer: "Because he was outstanding in his field!"
  },
  {
    id: 4,
    question: "What do you call a bear with no teeth?",
    answer: "A gummy bear!"
  },
  {
    id: 5,
    question: "Why couldn't the bicycle stand up by itself?",
    answer: "It was two tired!"
  }
];

// Create server
const server = http.createServer((req, res) => {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }
  
  const parsedUrl = url.parse(req.url, true);
  const path = parsedUrl.pathname;
  
  // Set content type
  res.setHeader('Content-Type', 'application/json');
  
  // Handle different endpoints
  if (path === '/jokes' && req.method === 'GET') {
    // Get all jokes
    res.writeHead(200);
    res.end(JSON.stringify({
      success: true,
      data: jokes,
      count: jokes.length
    }));
  } 
  else if (path === '/jokes/random' && req.method === 'GET') {
    // Get a random joke
    const randomIndex = Math.floor(Math.random() * jokes.length);
    const randomJoke = jokes[randomIndex];
    res.writeHead(200);
    res.end(JSON.stringify({
      success: true,
      data: randomJoke
    }));
  }
  else if (path.match(/\/jokes\/\d+/) && req.method === 'GET') {
    // Get specific joke by ID
    const jokeId = parseInt(path.split('/')[2]);
    const joke = jokes.find(j => j.id === jokeId);
    
    if (joke) {
      res.writeHead(200);
      res.end(JSON.stringify({
        success: true,
        data: joke
      }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({
        success: false,
        error: 'Joke not found'
      }));
    }
  }
  else if (path === '/jokes/count' && req.method === 'GET') {
    // Get joke count
    res.writeHead(200);
    res.end(JSON.stringify({
      success: true,
      count: jokes.length
    }));
  }
  else {
    // Handle 404
    res.writeHead(404);
    res.end(JSON.stringify({
      success: false,
      error: 'Endpoint not found'
    }));
  }
});

// Start server
const PORT = 3101;
server.listen(PORT, () => {
  console.log(`Joke API server running on port ${PORT}`);
  console.log(`Endpoints:`);
  console.log(`  GET /jokes - Get all jokes`);
  console.log(`  GET /jokes/random - Get a random joke`);
  console.log(`  GET /jokes/:id - Get specific joke by ID`);
  console.log(`  GET /jokes/count - Get total joke count`);
});