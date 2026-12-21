import { msg, part, plural } from "gt-react-native";

export const activeAgents = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`;

export const agentsReady = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} agent ready`, other: part`${{ count }} agents ready` })}`;

export const needAttention = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} needs attention`, other: part`${{ count }} need attention` })}`;
