#!/usr/bin/env node
import { main } from "../src/cli/index.ts";

process.exitCode = main(process.argv.slice(2));
