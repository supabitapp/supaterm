import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as aws from "@pulumi/aws";
import * as command from "@pulumi/command";
import * as pulumi from "@pulumi/pulumi";

const infraRoot = NodePath.join(import.meta.dirname, "..");
const boxDir = NodePath.join(infraRoot, "box");
const config = new pulumi.Config();
const irohInstanceName = config.require("irohInstance");
const irohStaticIpName = config.require("irohStaticIp");

const anywhere = { cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] };

const boxHash = (): string => {
  const hash = NodeCrypto.createHash("sha256");
  const paths = NodeFS.readdirSync(boxDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .toSorted();
  for (const path of paths) {
    hash
      .update(NodePath.relative(boxDir, path))
      .update("\0")
      .update(NodeFS.readFileSync(path))
      .update("\0");
  }
  return hash.digest("hex");
};

const iroh = new aws.lightsail.Instance(
  "iroh",
  {
    name: irohInstanceName,
    availabilityZone: "eu-north-1a",
    blueprintId: "amazon_linux_2023",
    bundleId: "nano_3_0",
    keyPairName: "SSH",
    ipAddressType: "dualstack",
    tags: { project: "supaterm", role: "iroh-relay" },
  },
  { protect: true, ignoreChanges: ["userData"] },
);

const irohStaticIp = new aws.lightsail.StaticIp(
  "iroh",
  { name: irohStaticIpName },
  { protect: true },
);

const irohStaticIpAttachment = new aws.lightsail.StaticIpAttachment("iroh", {
  staticIpName: irohStaticIp.name,
  instanceName: iroh.name,
});

const irohPorts = new aws.lightsail.InstancePublicPorts("iroh", {
  instanceName: iroh.name,
  portInfos: [
    { protocol: "tcp", fromPort: 22, toPort: 22, ...anywhere },
    { protocol: "tcp", fromPort: 80, toPort: 80, ...anywhere },
    { protocol: "tcp", fromPort: 443, toPort: 443, ...anywhere },
    { protocol: "udp", fromPort: 7842, toPort: 7842, ...anywhere },
  ],
});

const irohConverge = new command.local.Command(
  "iroh-converge",
  {
    create: "./scripts/converge.sh apply",
    dir: infraRoot,
    environment: { IROH_INSTANCE: iroh.name, AWS_REGION: aws.config.requireRegion() },
    triggers: [boxHash()],
  },
  { dependsOn: [iroh, irohPorts] },
);

export const irohPublicIp = irohStaticIpAttachment.ipAddress;
export const irohIpv6 = iroh.ipv6Addresses;
export const irohConvergeLog = irohConverge.stdout;
