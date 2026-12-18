# hospital-patient-management-system
# CareFlow

[![CI](https://github.com/degraftjohn2040-sudo/hospital-patient-management-system/actions/workflows/ci.yml/badge.svg)](https://github.com/degraftjohn2040-sudo/hospital-patient-management-system/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A modern, responsive hospital patient-management dashboard built with zero runtime dependencies.

CareFlow provides a clear clinical workspace for reviewing admissions, patient status, doctors, rooms, and diagnoses. It includes a small REST API and persistent JSON data store, making it easy to run locally and extend.

## Features

- Responsive patient-management dashboard
- Search and status filtering
- Create and edit patient records
- REST API for patient CRUD operations
- Persistent JSON data storage
- Mobile navigation and accessible modal interactions
- Dependency-free Node.js server
- Automated syntax and API tests

## Quick start

Requirements: Node.js 18 or newer.

```bash
npm start
```

Open `http://localhost:3000`.

For development with automatic server restarts:

```bash
npm run dev
```

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/patients` | List patients, optionally with `?search=` or `?status=` |
| `GET` | `/api/patients/:id` | Get one patient |
| `POST` | `/api/patients` | Create a patient |
| `PUT` | `/api/patients/:id` | Replace editable patient fields |
| `PATCH` | `/api/patients/:id` | Update selected patient fields |
| `DELETE` | `/api/patients/:id` | Delete a patient |

Example:

```bash
curl -X POST http://localhost:3000/api/patients \
  -H "Content-Type: application/json" \
  -d '{"name":"Jordan Lee","age":41,"gender":"Other","status":"Stable","diagnosis":"Routine follow-up"}'
```

## Test

```bash
npm test
npm run check
```

## Project structure

```text
.
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── data/
│   └── patients.json
├── test/
│   └── server.test.js
├── server.js
└── package.json
```

## Configuration

Set `PORT` to change the listening port:

```bash
PORT=8080 npm start
```

## Security and production use

This project is intended as a demo and educational implementation. It does not include authentication, authorization, encryption, audit trails, or a production database. Do not use it with real protected health information (PHI) until appropriate security controls and compliance requirements are implemented.

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run check` before submitting changes.

## License

[MIT](LICENSE)