#!/usr/bin/env python3
"""Live RPC verification script for QDay Aevum Testnet (Chain ID 44005) & tUSD8."""

import json
import sys
import time
import urllib.request

RPC_URL = "https://rpc-test.qday.info"
TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483"
EXPLORER = "https://explorer-test.qday.info"


def log(msg: str) -> None:
    ts = time.strftime("%H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def rpc(method: str, params: list) -> str:
    payload = json.dumps(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    ).encode("utf-8")
    req = urllib.request.Request(
        RPC_URL,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "aevum-agent-meter/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if "error" in body:
        raise RuntimeError(f"RPC error: {body['error']}")
    return body["result"]


def decode_abi_string(hex_data: str) -> str:
    raw = bytes.fromhex(hex_data[2:])
    if len(raw) < 64:
        return ""
    offset = int.from_bytes(raw[0:32], "big")
    length = int.from_bytes(raw[offset : offset + 32], "big")
    return raw[offset + 32 : offset + 32 + length].decode("utf-8", errors="replace")


def main() -> int:
    log(f"Verifying QDay Aevum Testnet RPC: {RPC_URL}")
    chain_id = int(rpc("eth_chainId", []), 16)
    block_num = int(rpc("eth_blockNumber", []), 16)
    log(f"Chain ID: {chain_id} (expected 44005)")
    log(f"Latest block: {block_num:,}")
    if chain_id != 44005:
        log("FAIL: Unexpected chain ID")
        return 1

    name_hex = rpc("eth_call", [{"to": TUSD8, "data": "0x06fdde03"}, "latest"])
    sym_hex = rpc("eth_call", [{"to": TUSD8, "data": "0x95d89b41"}, "latest"])
    dec_hex = rpc("eth_call", [{"to": TUSD8, "data": "0x313ce567"}, "latest"])
    sup_hex = rpc("eth_call", [{"to": TUSD8, "data": "0x18160ddd"}, "latest"])

    name = decode_abi_string(name_hex)
    symbol = decode_abi_string(sym_hex)
    decimals = int(dec_hex, 16)
    total_supply = int(sup_hex, 16) / (10**decimals)

    log(f"tUSD8 Contract: {TUSD8}")
    log(f"Explorer:       {EXPLORER}/address/{TUSD8}")
    log(f"Token Metadata: name={name!r}, symbol={symbol!r}, decimals={decimals}")
    log(f"Total Supply:   {total_supply:,.6f} {symbol}")
    log("PASS: QDay Aevum Testnet RPC and tUSD8 verified live.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
