//! A small server on this machine that gives each request the next answer of a script.
//! Shared by the tests that speak real HTTP.

#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::panic,
    clippy::missing_panics_doc,
    reason = "test support: no test uses all of it, and problems are reported by panicking"
)]

use std::{
    collections::{HashMap, VecDeque},
    fmt::Write as _,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
};

use serde_json::{Value, json};
use tinbox_agent::http::HttpCloud;

/// What the server was asked.
#[derive(Debug, Clone)]
pub struct Asked {
    pub method: String,
    pub path: String,
    /// Header names in lower case.
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

impl Asked {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).map(String::as_str)
    }

    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

/// What the server answers.
#[derive(Debug, Clone)]
pub struct Answer {
    status: u16,
    headers: Vec<(&'static str, String)>,
    body: Vec<u8>,
    /// The length the answer claims, when that is not the length of what is sent.
    claims: Option<usize>,
    /// The body is made from the request: what the cloud says to an outbox batch.
    acks: bool,
}

impl Answer {
    pub fn new(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: Vec::new(),
            claims: None,
            acks: false,
        }
    }

    /// Answers an outbox batch as the cloud does when it keeps every entry: with the
    /// highest number in it.
    pub fn ack() -> Self {
        let mut answer = Self::new(200).header("content-type", "application/json");
        answer.acks = true;
        answer
    }

    pub fn json(status: u16, body: &Value) -> Self {
        Self::new(status)
            .header("content-type", "application/json")
            .body(body.to_string().into_bytes())
    }

    pub fn header(mut self, name: &'static str, value: &str) -> Self {
        self.headers.push((name, value.to_owned()));
        self
    }

    pub fn body(mut self, body: Vec<u8>) -> Self {
        self.body = body;
        self
    }

    /// Says the answer is this long, sends what it has, and hangs up.
    pub fn claiming(mut self, bytes: usize) -> Self {
        self.claims = Some(bytes);
        self
    }
}

/// A server that gives each request the next answer of its script, one request to a
/// connection, and stops when the script is at its end.
pub struct Server {
    pub address: String,
    asked: Arc<Mutex<Vec<Asked>>>,
}

impl Server {
    pub fn with(script: Vec<Answer>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&asked);
        thread::spawn(move || {
            let mut script = VecDeque::from(script);
            while let Some(answer) = script.pop_front() {
                let Ok((stream, _)) = listener.accept() else {
                    return;
                };
                if let Some(request) = read_request(&stream) {
                    let answer = if answer.acks {
                        let highest = request.json()["entries"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|entry| entry["seq"].as_u64().unwrap())
                            .max()
                            .unwrap();
                        answer.body(json!({ "highestSeq": highest }).to_string().into_bytes())
                    } else {
                        answer
                    };
                    log.lock().unwrap().push(request);
                    // A client that has gone away is its own test's business.
                    let _ = write_answer(stream, &answer);
                }
            }
        });
        Self { address, asked }
    }

    pub fn cloud(&self) -> HttpCloud {
        HttpCloud::new(&self.address).unwrap()
    }

    pub fn asked(&self) -> Vec<Asked> {
        self.asked.lock().unwrap().clone()
    }
}

fn read_request(stream: &TcpStream) -> Option<Asked> {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    let mut words = first.split_whitespace();
    let (method, path) = (words.next()?.to_owned(), words.next()?.to_owned());
    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        headers.insert(name.to_ascii_lowercase(), value.trim().to_owned());
    }
    let length = headers
        .get("content-length")
        .and_then(|length| length.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(Asked {
        method,
        path,
        headers,
        body,
    })
}

fn write_answer(mut stream: TcpStream, answer: &Answer) -> std::io::Result<()> {
    let length = answer.claims.unwrap_or(answer.body.len());
    let mut head = format!(
        "HTTP/1.1 {} Scripted\r\ncontent-length: {length}\r\nconnection: close\r\n",
        answer.status
    );
    for (name, value) in &answer.headers {
        // Writing to a string cannot fail.
        let _ = write!(head, "{name}: {value}\r\n");
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(&answer.body)?;
    stream.flush()
}
