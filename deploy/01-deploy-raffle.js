const { network, ethers } = require("hardhat")
const { developmentChains, networkConfig } = require("../helper-hardhat-config")
const { verify } = require("../utils/verify")

const VRF_SUB_FUND_AMOUNT = ethers.utils.parseEther("2")

module.exports = async function ({ getNamedAccounts, deployments }) {
    const { deploy, log } = deployments
    const { deployer } = await getNamedAccounts()
    const chainId = network.config.chainId
    let vrfCoordinatorV2Address, subscriptionId

    if (developmentChains.includes(network.name)) {
        const vrfCoordinatorDeployment = await deployments.get("VRFCoordinatorV2Mock")
        vrfCoordinatorV2Address = vrfCoordinatorDeployment.address
        const vrfCoordinator = await ethers.getContractAt(
            "VRFCoordinatorV2Mock",
            vrfCoordinatorV2Address,
        )
        const transactionResponse = await vrfCoordinator.createSubscription()
        const transactionReceipt = await transactionResponse.wait(1)
        subscriptionId = transactionReceipt.events[0].args.subId

        // Fund the subscription
        await vrfCoordinator.fundSubscription(subscriptionId, VRF_SUB_FUND_AMOUNT)
    } else {
        vrfCoordinatorV2Address = networkConfig[chainId]["vrfCoordinatorV2"]
        subscriptionId = networkConfig[chainId]["subscriptionId"]
    }

    // Validate subscriptionId for live networks
    if (!developmentChains.includes(network.name)) {
        // subscriptionId should be a decimal string or number that fits into uint64
        const subIdNum =
            typeof subscriptionId === "string" ? subscriptionId : String(subscriptionId)
        if (!/^[0-9]+$/.test(subIdNum) || BigInt(subIdNum) > BigInt("18446744073709551615")) {
            throw new Error(
                `Invalid subscriptionId for network ${network.name}. Found '${subscriptionId}'. Please set a valid uint64 subscription id in helper-hardhat-config.js (for example: 42).`,
            )
        }
    }

    const entranceFees = networkConfig[chainId]["entranceFees"]
    const gasLane = networkConfig[chainId]["gasLane"]
    const callbackGasLimit = networkConfig[chainId]["callbackGasLimit"]
    const interval = networkConfig[chainId]["interval"]

    const args = [
        vrfCoordinatorV2Address,
        entranceFees,
        gasLane,
        subscriptionId,
        callbackGasLimit,
        interval,
    ]
    const raffle = await deploy("Raffel", {
        from: deployer,
        args: args,
        log: true,
        waitConfirmations: network.config.blockConfirmations || 1,
    })

    // If we're on a development chain, add the raffle contract as a consumer to the mock VRFCoordinator subscription
    if (developmentChains.includes(network.name)) {
        const vrfCoordinator = await ethers.getContractAt(
            "VRFCoordinatorV2Mock",
            vrfCoordinatorV2Address,
        )
        await vrfCoordinator.addConsumer(subscriptionId, raffle.address)
        log(`Added consumer: ${raffle.address} to subscription: ${subscriptionId}`)
    }

    if (!developmentChains.includes(network.name) && process.env.ETHERSCAN_API_KEY) {
        if (verify && typeof verify === "function") {
            log("Verifying...")
            await verify(raffle.address, args)
        } else {
            log("Verify helper not available, skipping contract verification")
        }
    }
    log("----------------------------------------------------")
}
module.exports.tags = ["all", "raffle"]
