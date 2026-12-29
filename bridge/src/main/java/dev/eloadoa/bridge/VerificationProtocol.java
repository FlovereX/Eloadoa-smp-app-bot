package dev.eloadoa.bridge;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.UUID;

/** Minimal status vocabulary. Never infer admission from a link. */
final class VerificationProtocol {
    enum Status { CHECKING, LINKED, UNLINKED, UNAVAILABLE }
    private VerificationProtocol() {}
    static String lookup(UUID uuid) {
        return "{\"uuid\":"+BridgeProtocol.json(uuid.toString())+"}";
    }
    static Status decode(String response) {
        return switch (response) {
            case "{\"kind\":\"linked\"}" -> Status.LINKED;
            case "{\"kind\":\"unlinked\"}" -> Status.UNLINKED;
            default -> Status.UNAVAILABLE;
        };
    }
    static int confirmedSteps(Status status) { return status == Status.LINKED ? 1 : 0; }
    static boolean mayTryTransfer(Status status, long ageMillis) {
        return status == Status.LINKED && ageMillis >= 0 && ageMillis <= 30_000;
    }
    static byte[] connect() {
        try {
            var bytes = new ByteArrayOutputStream();
            try (var out = new DataOutputStream(bytes)) {
                out.writeUTF("Connect");
                out.writeUTF("eloadoa");
            }
            return bytes.toByteArray();
        } catch (IOException impossible) { throw new IllegalStateException(impossible); }
    }
}
