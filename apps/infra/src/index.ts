import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as aws from "@pulumi/aws";
import * as cloudflare from "@pulumi/cloudflare";
import * as command from "@pulumi/command";
import * as oci from "@pulumi/oci";
import * as pulumi from "@pulumi/pulumi";
import * as tls from "@pulumi/tls";
import relays from "../relays.json" with { type: "json" };

const config = new pulumi.Config();
const zoneId = config.require("zoneId");
const ociCompartmentId = config.require("ociCompartmentId");
const relaySshKey = config.require("relaySshKey");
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

type Machine = {
  converge: command.local.Command;
  ipv4: pulumi.Output<string>;
  ipv6: pulumi.Output<string>;
  hostKey?: pulumi.Output<string>;
};

function createLightsailMachine(
  id: string,
  region: string,
  hostname: string,
  previous: command.local.Command[],
): Machine {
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
      environment: { IROH_INSTANCE: instance.name },
      triggers: [revision, instance.arn],
    },
    { dependsOn: [attachment, ports, ...previous] },
  );

  return {
    converge,
    ipv4: attachment.ipAddress,
    ipv6: instance.ipv6Addresses.apply(([address]) => {
      if (!address) throw new Error(`Missing IPv6 address for ${hostname}`);
      return address;
    }),
  };
}

function createOciMachine(
  id: string,
  region: string,
  hostname: string,
  previous: command.local.Command[],
): Machine {
  const compartmentId = ociCompartmentId;
  const provider = new oci.Provider(id, { region });
  const opts = { provider };
  const shape = "VM.Standard.A1.Flex";
  const everywhere = ["0.0.0.0/0", "::/0"];

  const vcn = new oci.core.Vcn(
    id,
    { compartmentId, displayName: id, cidrBlocks: ["10.0.0.0/16"], isIpv6enabled: true },
    opts,
  );
  const gateway = new oci.core.InternetGateway(
    id,
    { compartmentId, displayName: id, vcnId: vcn.id, enabled: true },
    opts,
  );
  const routes = new oci.core.RouteTable(
    id,
    {
      compartmentId,
      displayName: id,
      vcnId: vcn.id,
      routeRules: everywhere.map((destination) => ({
        destination,
        destinationType: "CIDR_BLOCK",
        networkEntityId: gateway.id,
      })),
    },
    opts,
  );
  const firewall = new oci.core.SecurityList(
    id,
    {
      compartmentId,
      displayName: id,
      vcnId: vcn.id,
      egressSecurityRules: everywhere.map((destination) => ({ destination, protocol: "all" })),
      ingressSecurityRules: [
        ...everywhere.flatMap((source) => [
          ...[22, 80, 443].map((port) => ({
            source,
            protocol: "6",
            tcpOptions: { min: port, max: port },
          })),
          { source, protocol: "17", udpOptions: { min: 7842, max: 7842 } },
        ]),
        { source: "0.0.0.0/0", protocol: "1", icmpOptions: { type: 3, code: 4 } },
        { source: "::/0", protocol: "58", icmpOptions: { type: 2 } },
      ],
    },
    opts,
  );
  const subnet = new oci.core.Subnet(
    id,
    {
      compartmentId,
      displayName: id,
      vcnId: vcn.id,
      cidrBlock: "10.0.0.0/24",
      ipv6cidrBlocks: [vcn.ipv6cidrBlocks.apply(([block]) => block!.replace(/\/56$/, "/64"))],
      routeTableId: routes.id,
      securityListIds: [firewall.id],
    },
    opts,
  );

  const hostKey = new tls.PrivateKey(`${id}-host`, { algorithm: "ED25519" });
  const userData = pulumi
    .all([hostKey.privateKeyOpenssh, hostKey.publicKeyOpenssh])
    .apply(([privateKey, publicKey]) =>
      Buffer.from(
        `#cloud-config\n${JSON.stringify({
          ssh_deletekeys: true,
          ssh_keys: { ed25519_private: privateKey, ed25519_public: publicKey.trim() },
        })}\n`,
      ).toString("base64"),
    );
  const domains = oci.identity.getAvailabilityDomainsOutput({ compartmentId }, opts);
  const images = oci.core.getImagesOutput(
    {
      compartmentId,
      operatingSystem: "Oracle Linux",
      operatingSystemVersion: "9",
      shape,
      sortBy: "TIMECREATED",
      sortOrder: "DESC",
      filters: [
        { name: "display_name", values: ["^Oracle-Linux-9\\.[0-9]+-aarch64-"], regex: true },
      ],
    },
    opts,
  );
  const instance = new oci.core.Instance(
    id,
    {
      compartmentId,
      displayName: hostname,
      availabilityDomain: domains.availabilityDomains.apply(([domain]) => domain!.name),
      shape,
      shapeConfig: { ocpus: 1, memoryInGbs: 6 },
      sourceDetails: { sourceType: "image", sourceId: images.images.apply(([image]) => image!.id) },
      createVnicDetails: { subnetId: subnet.id, assignPublicIp: "true", assignIpv6ip: true },
      instanceOptions: { areLegacyImdsEndpointsDisabled: true },
      metadata: { ssh_authorized_keys: relaySshKey, user_data: userData },
      freeformTags: { project: "supaterm", role: "iroh-relay" },
    },
    { ...opts, protect: true, ignoreChanges: ["sourceDetails"] },
  );

  const converge = new command.local.Command(
    `${id}-converge`,
    {
      create: "../scripts/converge.sh apply",
      environment: {
        IROH_INSTANCE: hostname,
        IROH_ADDRESS: instance.publicIp,
        IROH_HOST_KEY: hostKey.publicKeyOpenssh,
      },
      triggers: [revision, instance.id],
    },
    { dependsOn: [instance, firewall, ...previous] },
  );

  const vnic = oci.core
    .getVnicAttachmentsOutput({ compartmentId, instanceId: instance.id }, opts)
    .vnicAttachments.apply(([attachment]) =>
      oci.core.getVnicOutput({ vnicId: attachment!.vnicId }, opts),
    );

  return {
    converge,
    hostKey: hostKey.publicKeyOpenssh,
    ipv4: instance.publicIp,
    ipv6: vnic.ipv6addresses.apply(([address]) => {
      if (!address) throw new Error(`Missing IPv6 address for ${hostname}`);
      return address;
    }),
  };
}

const machines = { aws: createLightsailMachine, oci: createOciMachine };

function createRelay(
  hostname: string,
  { cloud, region }: { cloud: string; region: string },
  previous: command.local.Command[],
) {
  if (!(cloud in machines)) throw new Error(`Unknown cloud ${cloud} for ${hostname}`);
  const id = `iroh-${region}`;
  const machine = machines[cloud as keyof typeof machines](id, region, hostname, previous);
  const record = (type: "A" | "AAAA", content: pulumi.Output<string>) =>
    new cloudflare.DnsRecord(
      `${id}-${type.toLowerCase()}`,
      { zoneId, name: hostname, type, content, proxied: false, ttl: 300 },
      {
        protect: true,
        dependsOn: [machine.converge],
        aliases:
          hostname === "iroh.supaterm.com"
            ? [{ name: `iroh-eu-west-2-${type.toLowerCase()}` }]
            : [],
      },
    );

  return {
    converge: machine.converge,
    hostKey: machine.hostKey,
    address: {
      region,
      ipv4: record("A", machine.ipv4).content,
      ipv6: record("AAAA", machine.ipv6).content,
    },
  };
}

const retiredLondon = { protect: false, retainOnDelete: true };
new aws.lightsail.Instance(
  "iroh-eu-west-2",
  {
    region: "eu-west-2",
    name: "iroh.supaterm.com",
    availabilityZone: "eu-west-2a",
    blueprintId: "amazon_linux_2023",
    bundleId: "nano_3_0",
    ipAddressType: "dualstack",
    tags: { project: "supaterm", role: "iroh-relay" },
  },
  retiredLondon,
);
new aws.lightsail.StaticIp(
  "iroh-eu-west-2",
  { region: "eu-west-2", name: "iroh-eu-west-2-ip" },
  retiredLondon,
);

export const addresses: Record<string, ReturnType<typeof createRelay>["address"]> = {};
export const hostKeys: Record<string, pulumi.Output<string>> = {};
let previous: command.local.Command[] = [];
for (const [hostname, relay] of Object.entries(relays)) {
  const created = createRelay(hostname, relay, previous);
  addresses[hostname] = created.address;
  if (created.hostKey) hostKeys[hostname] = created.hostKey;
  previous = [created.converge];
}
