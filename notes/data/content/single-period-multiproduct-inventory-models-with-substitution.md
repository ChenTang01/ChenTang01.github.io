- The paper studies a single-period multiproduct inventory model with **full downward substitution**, where a higher-grade product can satisfy lower-grade demand, but not the reverse.

- Let $P(x,y)$ be the expected profit when the initial inventory is $x$ and the post-order inventory level is $y$:

  $$
  P(x,y)
  =
  -\sum_{i=1}^{N} c_i(y_i-x_i)
  +
  E_D[G(y,D)].
  $$

- The second-stage allocation decision is characterized by three sets of variables:
  - $w_{ij}$: amount of product $i$ used to satisfy demand class $j$.
  - $u_j$: unmet demand of class $j$.
  - $v_i$: leftover inventory of product $i$.

- The second-stage profit is:

  $$
  G(y,d)
  =
  \max_{w,u,v}
  \left\{
  \sum_{i=1}^{N}\sum_{j=i}^{N} a_{ij}w_{ij}
  +
  \sum_{i=1}^{N}s_i v_i
  -
  \sum_{j=1}^{N}\pi_j u_j
  \right\}.
  $$

- The demand-balance constraints are:

  $$
  u_j+\sum_{i=1}^{j}w_{ij}=d_j,
  \qquad j=1,\ldots,N.
  $$

- The inventory-balance constraints are:

  $$
  v_i+\sum_{j=i}^{N}w_{ij}=y_i,
  \qquad i=1,\ldots,N.
  $$

- The second-stage allocation problem is a restricted transportation problem:

- The paper proves that, under its economic assumptions, the optimal second-stage allocation can be found by a greedy algorithm.

- The greedy allocation rule is:
  - Serve demand class $1$ using product $1$.
  - Serve demand class $2$ first using product $2$, then product $1$ if needed.
  - Serve demand class $3$ first using product $3$, then product $2$, then product $1$.
  - Continue similarly for lower classes.

- The proof uses the theory of **Monge sequences** in transportation problems.

- The authors show that the arc ordering induced by downward substitution satisfies a Monge property under their assumptions.
- Therefore, the greedy allocation is optimal.

- The paper proves that the expected profit function $P(x,y)$ is:
  - Concave.
  - Submodular.

- The main conclusion is that ==*full downward substitution creates a structured second-stage allocation problem whose optimal solution can be obtained by a greedy rule rather than by solving a general transportation problem.*==

- The key OM insight is that ==*if one product has more inventory, the marginal value of another substitutable product decreases.*==
