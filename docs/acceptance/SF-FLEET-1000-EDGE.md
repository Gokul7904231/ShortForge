# SF-FLEET-1000-EDGE — 1,000-Job Edge-Verified Fleet Soak Verdict

## Mandatory Disclosures

1. Media verification runs at the worker edge; control plane audits a seeded 10% sample. This is NOT full control-plane verification of every artifact.
2. Control plane ran NODE_ENV=test. TreasuryEconomicPermit production admission was NOT exercised.
3. box7, box11, box12 lost the WARP overlay mid-run; fleet degraded to 6 nodes.
4. box4 remained suspended for the entire program (never woken).
5. Cross-node determinism was proven separately (25/25 byte-identical pairs), not in f1000b.

---

## Summary (`f1000b`)

```
RUN: f1000b   TOPOLOGY: 9 worker nodes + box1 control plane (box2 drained)
TOTAL 1000 | PASSED 1000 | DLQ 0 | DEGRADED_TTS 0 | tts_engine kokoro 1000/1000
WALL 8550.9 s (2.38 h)      [f1000a baseline: 24144.5 s / 6.71 h]
LATENCY p50 67.81 s | p95 145.59 s | p99 164.19 s   [f1000a p50: 248.90 s]
EDGE AUDIT: 119 sampled (seeded sha256(jobId)%10==0), 119/119 matched, 0 suspect
NODES: 6 carried 955/1000 after box7/box11/box12 overlay disconnects
STATISTICAL BOUND: >=99.7% yield at 95% CI (rule of three). NOT 99.9%.
```

- **Image Digest (all 9 workers):** `sha256:9ab0816f4b79201e99f6d0008af14abb9981cc436450243fa6606098f01de147`
- **FFmpeg:** `7.1.5-0+deb13u1`
- **Kokoro Model Hash:** `7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5`
- **Control-Plane Trust Boundary (unchanged on `box1`):** lease/token/attemptId validation, `fs.existsSync`, streaming SHA-256 of received bytes, byte-length check, CAS commit.

---

## Per-Node Throughput & Latency (`f1000b`)

| Worker | Passed | p50 | p95 |
|---|---:|---:|---:|
| `instabox-box13` | 224 | 65.9s | 136.9s |
| `instabox-box5` | 178 | 70.2s | 143.3s |
| `instabox-box10` | 170 | 67.4s | 149.7s |
| `instabox-box6` | 150 | 64.6s | 149.7s |
| `instabox-box3` | 137 | 69.8s | 150.4s |
| `instabox-box8` | 96 | 73.5s | 151.9s |
| `instabox-box12` | 34 | 69.4s | 156.5s |
| `instabox-box11` | 7 | 66.4s | 137.5s |
| `instabox-box7` | 4 | 107.0s | 126.1s |

---

## Appendix: 119 Sampled `jobIds` (100% Control-Side Match)

1. `fleet-f1000b-0007-story`
2. `fleet-f1000b-0017-facts`
3. `fleet-f1000b-0022-motivational`
4. `fleet-f1000b-0031-story`
5. `fleet-f1000b-0048-quiz`
6. `fleet-f1000b-0047-story`
7. `fleet-f1000b-0059-story`
8. `fleet-f1000b-0058-motivational`
9. `fleet-f1000b-0071-story`
10. `fleet-f1000b-0076-quiz`
11. `fleet-f1000b-0081-facts`
12. `fleet-f1000b-0082-motivational`
13. `fleet-f1000b-0088-quiz`
14. `fleet-f1000b-0089-facts`
15. `fleet-f1000b-0102-motivational`
16. `fleet-f1000b-0119-story`
17. `fleet-f1000b-0127-story`
18. `fleet-f1000b-0131-story`
19. `fleet-f1000b-0134-motivational`
20. `fleet-f1000b-0139-story`
21. `fleet-f1000b-0138-motivational`
22. `fleet-f1000b-0141-facts`
23. `fleet-f1000b-0182-motivational`
24. `fleet-f1000b-0187-story`
25. `fleet-f1000b-0191-story`
26. `fleet-f1000b-0192-quiz`
27. `fleet-f1000b-0208-quiz`
28. `fleet-f1000b-0233-facts`
29. `fleet-f1000b-0244-quiz`
30. `fleet-f1000b-0246-motivational`
31. `fleet-f1000b-0276-quiz`
32. `fleet-f1000b-0283-story`
33. `fleet-f1000b-0285-facts`
34. `fleet-f1000b-0297-facts`
35. `fleet-f1000b-0298-motivational`
36. `fleet-f1000b-0304-quiz`
37. `fleet-f1000b-0303-story`
38. `fleet-f1000b-0307-story`
39. `fleet-f1000b-0315-story`
40. `fleet-f1000b-0317-facts`
41. `fleet-f1000b-0342-motivational`
42. `fleet-f1000b-0362-motivational`
43. `fleet-f1000b-0368-quiz`
44. `fleet-f1000b-0374-motivational`
45. `fleet-f1000b-0380-quiz`
46. `fleet-f1000b-0389-facts`
47. `fleet-f1000b-0391-story`
48. `fleet-f1000b-0401-facts`
49. `fleet-f1000b-0404-quiz`
50. `fleet-f1000b-0410-motivational`
51. `fleet-f1000b-0414-motivational`
52. `fleet-f1000b-0424-quiz`
53. `fleet-f1000b-0429-facts`
54. `fleet-f1000b-0430-motivational`
55. `fleet-f1000b-0449-facts`
56. `fleet-f1000b-0454-motivational`
57. `fleet-f1000b-0460-quiz`
58. `fleet-f1000b-0475-story`
59. `fleet-f1000b-0481-facts`
60. `fleet-f1000b-0490-motivational`
61. `fleet-f1000b-0491-story`
62. `fleet-f1000b-0529-facts`
63. `fleet-f1000b-0531-story`
64. `fleet-f1000b-0533-facts`
65. `fleet-f1000b-0553-facts`
66. `fleet-f1000b-0555-story`
67. `fleet-f1000b-0573-facts`
68. `fleet-f1000b-0583-story`
69. `fleet-f1000b-0588-quiz`
70. `fleet-f1000b-0596-quiz`
71. `fleet-f1000b-0625-facts`
72. `fleet-f1000b-0622-motivational`
73. `fleet-f1000b-0628-quiz`
74. `fleet-f1000b-0646-motivational`
75. `fleet-f1000b-0657-facts`
76. `fleet-f1000b-0667-story`
77. `fleet-f1000b-0682-motivational`
78. `fleet-f1000b-0686-motivational`
79. `fleet-f1000b-0687-story`
80. `fleet-f1000b-0695-story`
81. `fleet-f1000b-0714-motivational`
82. `fleet-f1000b-0716-quiz`
83. `fleet-f1000b-0722-motivational`
84. `fleet-f1000b-0727-story`
85. `fleet-f1000b-0734-motivational`
86. `fleet-f1000b-0753-facts`
87. `fleet-f1000b-0765-facts`
88. `fleet-f1000b-0771-story`
89. `fleet-f1000b-0779-story`
90. `fleet-f1000b-0796-quiz`
91. `fleet-f1000b-0797-facts`
92. `fleet-f1000b-0803-story`
93. `fleet-f1000b-0809-facts`
94. `fleet-f1000b-0830-motivational`
95. `fleet-f1000b-0854-motivational`
96. `fleet-f1000b-0857-facts`
97. `fleet-f1000b-0863-story`
98. `fleet-f1000b-0864-quiz`
99. `fleet-f1000b-0870-motivational`
100. `fleet-f1000b-0885-facts`
101. `fleet-f1000b-0891-story`
102. `fleet-f1000b-0894-motivational`
103. `fleet-f1000b-0895-story`
104. `fleet-f1000b-0896-quiz`
105. `fleet-f1000b-0901-facts`
106. `fleet-f1000b-0904-quiz`
107. `fleet-f1000b-0906-motivational`
108. `fleet-f1000b-0908-quiz`
109. `fleet-f1000b-0911-story`
110. `fleet-f1000b-0909-facts`
111. `fleet-f1000b-0910-motivational`
112. `fleet-f1000b-0925-facts`
113. `fleet-f1000b-0944-quiz`
114. `fleet-f1000b-0967-story`
115. `fleet-f1000b-0973-facts`
116. `fleet-f1000b-0974-motivational`
117. `fleet-f1000b-0982-motivational`
118. `fleet-f1000b-0995-story`
119. `fleet-f1000b-0997-facts`
