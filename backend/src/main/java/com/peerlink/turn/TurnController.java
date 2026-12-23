package com.peerlink.turn;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class TurnController {

    private final TurnCredentialService turnCredentialService;

    public TurnController(TurnCredentialService turnCredentialService) {
        this.turnCredentialService = turnCredentialService;
    }

    @GetMapping("/turn-credentials")
    public ResponseEntity<IceServersResponse> getTurnCredentials() {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(turnCredentialService.getCredentials());
    }
}
