#!/usr/bin/env node
/*
  Lightweight Etherscan V2 verification helper.
  - Reads the deployed contract address from deployments/<network>/Raffel.json (adjust name if different)
  - Finds the corresponding Hardhat build-info input (compilation input) and submits it to Etherscan V2 verify endpoint.
  - Requires environment variable ETHERSCAN_API_KEY and NETWORK (e.g., sepolia).

  Usage:
    ETHERSCAN_API_KEY=yourkey node scripts/verify-on-etherscan.js --network sepolia

  Notes:
  - This is a best-effort script. Etherscan V2 API expectations may vary; the script prints the API response.
  - It does not change your project config or dependencies.
*/

const fs = require("fs")
const path = require("path")
const https = require("https")

async function main() {
    const args = process.argv.slice(2)
    const networkFlagIndex = args.indexOf("--network")
    const network =
        networkFlagIndex >= 0 && args[networkFlagIndex + 1] ? args[networkFlagIndex + 1] : "sepolia"
    const apiKey = process.env.ETHERSCAN_API_KEY
    if (!apiKey) {
        console.error("Please set ETHERSCAN_API_KEY in environment.")
        process.exit(1)
    }

    const deploymentsDir = path.join(__dirname, "..", "deployments", network)
    const artifactName = "Raffel.json"
    const artifactPath = path.join(deploymentsDir, artifactName)
    if (!fs.existsSync(artifactPath)) {
        console.error(
            `Could not find deployment artifact at ${artifactPath}. Deploy first or pass the correct network.`,
        )
        process.exit(1)
    }
    const deployed = JSON.parse(fs.readFileSync(artifactPath, "utf8"))
    const contractAddress = deployed.address
    console.log("Found deployed address:", contractAddress)

    // Find build-info JSON that contains this contract
    const buildInfoDir = path.join(__dirname, "..", "artifacts", "build-info")
    if (!fs.existsSync(buildInfoDir)) {
        console.error(
            "No build-info directory found. Run a compilation first (yarn hardhat compile).",
        )
        process.exit(1)
    }

    const buildFiles = fs.readdirSync(buildInfoDir).map((f) => path.join(buildInfoDir, f))
    let found = null
    for (const bf of buildFiles) {
        try {
            const info = JSON.parse(fs.readFileSync(bf, "utf8"))
            const output = info.output || {}
            const contracts = output.contracts || {}
            for (const sourceFile of Object.keys(contracts)) {
                const contractsInFile = contracts[sourceFile]
                for (const contractName of Object.keys(contractsInFile)) {
                    if (
                        contractName.toLowerCase().includes("raffel") ||
                        contractName === "Raffel"
                    ) {
                        // Found the compiled contract
                        found = { buildInfoPath: bf, sourceFile, contractName, input: info.input }
                        break
                    }
                }
                if (found) break
            }
        } catch (e) {
            // ignore parse errors
        }
        if (found) break
    }

    if (!found) {
        console.error(
            "Could not find build-info for contract Raffel. Ensure you compiled and the contract name matches.",
        )
        process.exit(1)
    }

    console.log("Found build-info:", found.buildInfoPath)

    const verificationPayload = {
        // Etherscan V2 expects structured files; we'll provide a files map with filenames -> content
        contractAddress,
        compilerVersion: guessCompilerVersion(found.input),
        sourceFiles: {},
        contractName: found.contractName,
        constructorArguments: deployed.constructorArguments || "",
    }

    // Build files map from input.sources
    const sources = found.input.sources || {}
    for (const [filename, fileobj] of Object.entries(sources)) {
        // fileobj.content should exist
        verificationPayload.sourceFiles[filename] = fileobj.content || ""
    }

    // Determine endpoint for network
    const endpoint = etherscanV2EndpointForNetwork(network)
    if (!endpoint) {
        console.error("Unsupported network for Etherscan V2 endpoint:", network)
        process.exit(1)
    }

    console.log("Submitting verification to", endpoint)

    const postBody = JSON.stringify(verificationPayload)

    const options = {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(postBody),
            "X-API-Key": apiKey,
        },
    }

    await httpRequest(endpoint, options, postBody)
}

function guessCompilerVersion(input) {
    if (!input || !input.settings || !input.settings.compilationTarget) {
        // fallback
        return "v0.8.7+commit.e28d00a7"
    }
    // try to extract compiler version from input.settings
    if (input.compiler && input.compiler.version) return input.compiler.version
    // fallback
    return "v0.8.7+commit.e28d00a7"
}

function etherscanV2EndpointForNetwork(network) {
    // Etherscan V2 API base per network
    const mapping = {
        sepolia: "https://api-sepolia.etherscan.io/api/v2/contract/verify",
        mainnet: "https://api.etherscan.io/api/v2/contract/verify",
    }
    return mapping[network]
}

function httpRequest(urlString, options, body) {
    return new Promise((resolve, reject) => {
        const urlObj = new URL(urlString)
        const reqOptions = {
            hostname: urlObj.hostname,
            path: urlObj.pathname + urlObj.search,
            method: options.method || "POST",
            headers: options.headers || {},
        }

        const req = https.request(reqOptions, (res) => {
            let data = ""
            res.on("data", (chunk) => (data += chunk))
            res.on("end", () => {
                try {
                    const parsed = JSON.parse(data)
                    console.log("Etherscan response:")
                    console.log(JSON.stringify(parsed, null, 2))
                    resolve(parsed)
                } catch (e) {
                    console.log("Non-JSON response from Etherscan:")
                    console.log(data)
                    resolve(data)
                }
            })
        })
        req.on("error", (err) => reject(err))
        if (body) req.write(body)
        req.end()
    })
}

main().catch((e) => {
    console.error("Verification script failed:")
    console.error(e && e.message ? e.message : e)
    process.exit(1)
})
