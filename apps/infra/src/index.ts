import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as aws from "@pulumi/aws";
import * as cloudflare from "@pulumi/cloudflare";
import * as command from "@pulumi/command";
import * as pulumi from "@pulumi/pulumi";
import relays from "../relays.json" with { type: "json" };

const zoneId = new pulumi.Config().require("zoneId");
const boxDir = NodePath.join(import.meta.dirname, "..", "box");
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

const revision = boxHash();

function createRelay(region: string, hostname: string, previous?: command.local.Command) {
  const id = `iroh-${region}`;
  const instance = new aws.lightsail.Instance(
    id,
    {
      region,
      name: hostname,
      availabilityZone: `${region}a`,
      blueprintId: "amazon_linux_2023",
      bundleId: "nano_3_0",
      ipAddressType: "dualstack",
      tags: { project: "supaterm", role: "iroh-relay" },
    },
    { protect: true },
  );

  const ip = new aws.lightsail.StaticIp(id, { region, name: `${id}-ip` }, { protect: true });
  const attachment = new aws.lightsail.StaticIpAttachment(
    id,
    { region, staticIpName: ip.name, instanceName: instance.name },
    { retainOnDelete: true },
  );

  const ports = new aws.lightsail.InstancePublicPorts(
    id,
    {
      region,
      instanceName: instance.name,
      portInfos: [
        { protocol: "tcp", fromPort: 22, toPort: 22, ...anywhere },
        { protocol: "tcp", fromPort: 80, toPort: 80, ...anywhere },
        { protocol: "tcp", fromPort: 443, toPort: 443, ...anywhere },
        { protocol: "udp", fromPort: 7842, toPort: 7842, ...anywhere },
      ],
    },
    { retainOnDelete: true },
  );

  const converge = new command.local.Command(
    `${id}-converge`,
    {
      create: "../scripts/converge.sh apply",
      environment: { IROH_INSTANCE: instance.name, AWS_REGION: region },
      triggers: [revision, instance.arn],
    },
    { dependsOn: [attachment, ports, ...(previous ? [previous] : [])] },
  );

  const ipv6 = instance.ipv6Addresses.apply(([address]) => {
    if (!address) throw new Error(`Missing IPv6 address for ${hostname}`);
    return address;
  });
  const record = (type: "A" | "AAAA", content: pulumi.Output<string>) =>
    new cloudflare.DnsRecord(
      `${id}-${type.toLowerCase()}`,
      { zoneId, name: hostname, type, content, proxied: false, ttl: 300 },
      { protect: true, dependsOn: [converge] },
    );

  return {
    converge,
    address: {
      region,
      ipv4: record("A", attachment.ipAddress).content,
      ipv6: record("AAAA", ipv6).content,
    },
  };
}

export const addresses: Record<string, ReturnType<typeof createRelay>["address"]> = {};
let previous: command.local.Command | undefined;
for (const [region, hostname] of Object.entries(relays)) {
  const relay = createRelay(region, hostname, previous);
  addresses[hostname] = relay.address;
  previous = relay.converge;
}
