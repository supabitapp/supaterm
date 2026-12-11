import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as aws from "@pulumi/aws";
import * as command from "@pulumi/command";
import * as pulumi from "@pulumi/pulumi";

const boxDir = NodePath.join(import.meta.dirname, "..", "box");
const config = new pulumi.Config();
const irohInstanceName = config.require("irohInstance");
const irohStaticIpName = config.require("irohStaticIp");

const anywhere = { cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] };

const boxHash = (): string => {
  const hash = NodeCrypto.createHash("sha256");
  const tracked = NodeChildProcess.execFileSync("git", ["ls-files", "-z"], {
    cwd: boxDir,
    encoding: "utf8",
  });
  for (const path of tracked.split("\0").filter(Boolean).toSorted()) {
    hash
      .update(path)
      .update("\0")
      .update(NodeFS.readFileSync(NodePath.join(boxDir, path)))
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

const irohStaticIpAttachment = new aws.lightsail.StaticIpAttachment(
  "iroh",
  { staticIpName: irohStaticIp.name, instanceName: iroh.name },
  { retainOnDelete: true },
);

const irohPorts = new aws.lightsail.InstancePublicPorts(
  "iroh",
  {
    instanceName: iroh.name,
    portInfos: [
      { protocol: "tcp", fromPort: 22, toPort: 22, ...anywhere },
      { protocol: "tcp", fromPort: 80, toPort: 80, ...anywhere },
      { protocol: "tcp", fromPort: 443, toPort: 443, ...anywhere },
      { protocol: "udp", fromPort: 7842, toPort: 7842, ...anywhere },
    ],
  },
  // Deleting this resource closes every port it lists, including on replacement.
  { retainOnDelete: true },
);

const irohConverge = new command.local.Command(
  "iroh-converge",
  {
    create: "../scripts/converge.sh apply",
    environment: { IROH_INSTANCE: iroh.name, AWS_REGION: aws.config.requireRegion() },
    triggers: [boxHash()],
  },
  { dependsOn: [iroh, irohPorts] },
);

export const irohPublicIp = irohStaticIpAttachment.ipAddress;
export const irohIpv6 = iroh.ipv6Addresses;
export const irohConvergeLog = irohConverge.stdout;
