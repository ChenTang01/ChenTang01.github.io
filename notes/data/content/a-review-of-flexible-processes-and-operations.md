<img src="media/pic/flexible-processes-designs.svg" alt="Flexibility designs" style="zoom:50%;" />

- **Independent Capacity Allocations** (Single-period problem)
  - Model: $Z(d,A)=\max \sum_{(i,j)\in A} x_{ij}, s.t. \sum_{i=1}^{m} x_{ij} \le d_j, \sum_{j=1}^{n} x_{ij} \le C_i.$
    - A sparse flexibility design $A$ is $(1-\epsilon)$-optimal in expectation if $E_D[Z(D,A)] \ge (1-\epsilon)E_D[Z(D,F)].$
    - A sparse flexibility design $A$ is $(1-\epsilon)$-optimal in the worst case if $Z(d,A) \ge (1-\epsilon)Z(d,F), \qquad \forall d\in S.$
  - Performance of Long Chain: Leftover capacity: $X \stackrel{d}{=} \max\{0,\, C - (D-X)^+\}.$ When the variability of demand is small, the long chain has a huge performance guarantee. The performance is decreasing in $n$.
  - K-Chain:

    \[
    \lim_{n\to\infty}
    \frac{\mathbb{E}_D[Z(D,C_n^k)]}{\mathbb{E}_D[Z(D,F_n)]}
    \ge
    \frac{k+3}{4}
    -
    \frac{\sqrt{(k-1)^2+4\left(\frac{\sigma}{\lambda}\right)^2}}{4}.
    \]

  - Graph Expander Design: Good sparse flexibility designs should have strong expansion. A bipartite graph $G=(U,W,A)$ is an $(a,\epsilon)$-expander if, for every product subset $V\subseteq W$ with $|V|\le an$,

    $$
    |C_A(V)|>\frac{1-\epsilon}{a}|V|,
    $$

    where $C_A(V)=\{i\in U:(i,j)\in A \text{ for some } j\in V\}$ is the set of capacity nodes connected to $V$. Preventing subset-level bottlenecks and explains why well-connected sparse structures can perform close to full flexibility.

- **Dependent Capacity Allocations**
  - Multi-period problem: offline allocation + backlog / online allocation + lost sales.
