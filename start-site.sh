#!/bin/bash

# Script to fully start the chess site
# This script navigates to the project directory (where this script lives), installs dependencies, builds, and starts the dev server

set -e  # Exit on any error

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Navigating to project directory: $PROJECT_DIR"
cd "$PROJECT_DIR"

echo "Installing dependencies..."
npm install

echo "Building the project..."
npm run build

echo "Starting the development server..."
npm run dev
